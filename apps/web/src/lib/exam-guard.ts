import {
  classifyViewportAnomaly,
  classifyVisibilityLoss,
  type ExemptionType,
  type ViolationType,
  type WebGuardPolicy,
} from '@karizmi/shared';
import { isFullscreenSupported, isTouchMobileDevice } from './security-adapter';

interface FullscreenDocument extends Document {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}

interface FullscreenElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
}

type NavigatorWithWakeLock = Navigator & {
  wakeLock?: {
    request: (type: 'screen') => Promise<WakeLockSentinelLike>;
  };
};

export function isFullscreenActive(): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as FullscreenDocument;
  return Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
}

export async function enterExamFullscreen(): Promise<boolean> {
  if (typeof document === 'undefined') return false;
  if (isFullscreenActive()) return true;
  const el = document.documentElement as FullscreenElement;
  try {
    if (el.requestFullscreen) {
      await el.requestFullscreen();
      return true;
    }
    if (el.webkitRequestFullscreen) {
      await el.webkitRequestFullscreen();
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export async function exitExamFullscreen(): Promise<void> {
  if (typeof document === 'undefined' || !isFullscreenActive()) return;
  const doc = document as FullscreenDocument;
  try {
    if (doc.exitFullscreen) await doc.exitFullscreen();
    else if (doc.webkitExitFullscreen) await doc.webkitExitFullscreen();
  } catch {
    // Ignore errors when already exited
  }
}

export interface ExamGuardCallbacks {
  onViolation: (
    violationType: ViolationType,
    reason: string,
    meta?: { idleDurationMs?: number; details?: Record<string, string | number | boolean | null> },
  ) => void;
  onVisibilityReturn?: (hiddenDurationMs: number) => void;
  onExemption: (exemptionType: ExemptionType, reason: string, idleDurationMs?: number) => void;
  onScreenshotBlackout: () => void;
  onFullscreenStateChange?: (active: boolean) => void;
}

export interface ExamGuardController {
  start: () => void;
  stop: () => void;
  markInternalUiAction: (durationMs?: number) => void;
  reenterFullscreen: () => Promise<boolean>;
}

export function createExamGuard(params: {
  attemptId: string;
  policy: WebGuardPolicy;
  allowScreenReaderMode?: boolean;
  callbacks: ExamGuardCallbacks;
}): ExamGuardController {
  const { attemptId, policy, allowScreenReaderMode = false, callbacks } = params;
  const guardActive = policy.maxViolationsBeforeLock > 0 || policy.requireFullscreen || policy.blockClipboard;

  let running = false;
  let stopped = false;
  let lastInteractionAt = Date.now();
  let lastSwitchShortcutAt: number | null = null;
  let lastOrientationChangeAt = 0;
  let lastDpr = typeof window !== 'undefined' ? window.devicePixelRatio : 1;
  let lastDprChangeAt = 0;
  let internalUiGraceUntil = 0;
  let lastViolationAt = 0;
  let splitScreenSince: number | null = null;
  let wakeLock: WakeLockSentinelLike | null = null;
  let channel: BroadcastChannel | null = null;
  let mutationObserver: MutationObserver | null = null;
  let viewportTimer: number | null = null;
  let blurTimeout: number | null = null;
  let enteredFullscreenAt = 0;
  const tabId = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  const lsKey = `karizmi_active_tab_${attemptId}`;

  const isMobile = isTouchMobileDevice();
  const fsSupported = isFullscreenSupported();

  const emitViolation = (
    type: ViolationType,
    reason: string,
    meta?: { idleDurationMs?: number; details?: Record<string, string | number | boolean | null> },
  ) => {
    if (!running || stopped) return;
    const now = Date.now();
    // Deduplicate simultaneous cascade events (e.g., Esc causing fullscreenchange + blur within 800ms)
    if (now - lastViolationAt < 800) return;
    lastViolationAt = now;
    callbacks.onViolation(type, reason, meta);
  };

  const acquireWakeLock = async () => {
    const nav = navigator as NavigatorWithWakeLock;
    if (!nav.wakeLock) return;
    try {
      if (wakeLock && !wakeLock.released) return;
      wakeLock = await nav.wakeLock.request('screen');
    } catch {
      // Battery saver or unsupported context — idle screen-sleep exemption still protects student!
    }
  };

  const releaseWakeLock = async () => {
    if (wakeLock && !wakeLock.released) {
      try {
        await wakeLock.release();
      } catch {
        // Ignore
      }
    }
    wakeLock = null;
  };

  const onUserActivity = () => {
    lastInteractionAt = Date.now();
  };

  const onFullscreenChange = () => {
    const active = isFullscreenActive();
    callbacks.onFullscreenStateChange?.(active);
    if (!running || stopped) return;
    if (active) {
      enteredFullscreenAt = Date.now();
      return;
    }
    // Only flag fullscreen exit if fullscreen is required, supported, and not inside idle sleep
    if (policy.requireFullscreen && fsSupported && enteredFullscreenAt > 0) {
      const idleDurationMs = Date.now() - lastInteractionAt;
      if (document.hidden && idleDurationMs >= policy.idleGraceSeconds * 1000) {
        // Phone screen turned off while idle, which also exits fullscreen — let visibilitychange exempt it
        return;
      }
      emitViolation('FULLSCREEN_EXIT', 'Keluar dari mode layar penuh ujian.', { idleDurationMs });
    }
  };

  let edgeAt = 0;
  let hiddenAt = 0;
  let idleAtHide: number | null = null;
  const onPointerLeave = (event: PointerEvent) => {
    if (
      !isMobile &&
      event.pointerType === 'mouse' &&
      (event.clientX <= 2 ||
        event.clientY <= 2 ||
        event.clientX >= window.innerWidth - 2 ||
        event.clientY >= window.innerHeight - 2)
    )
      edgeAt = Date.now();
  };
  const onVisibilityChange = () => {
    if (!running || stopped) return;
    if (document.visibilityState === 'visible') {
      if (hiddenAt) {
        const hiddenDurationMs = Math.max(0, Date.now() - hiddenAt);
        hiddenAt = 0;
        callbacks.onVisibilityReturn?.(hiddenDurationMs);
        if (idleAtHide != null) {
          const result = classifyVisibilityLoss({
            idleDurationMs: idleAtHide,
            idleGraceSeconds: policy.idleGraceSeconds,
            recentSwitchShortcutMs: null,
            hiddenDurationMs,
          });
          if (result.kind === 'EXEMPTION')
            callbacks.onExemption(result.exemptionType, result.reason, idleAtHide);
          else
            emitViolation(result.violationType, result.reason, {
              idleDurationMs: idleAtHide,
              details: { hiddenDurationMs },
            });
          idleAtHide = null;
        }
      }
      void acquireWakeLock();
      return;
    }

    const now = Date.now();
    const idleDurationMs = now - lastInteractionAt;
    const recentSwitchShortcutMs = lastSwitchShortcutAt !== null ? now - lastSwitchShortcutAt : null;

    hiddenAt = now;
    const classified = classifyVisibilityLoss({
      wakeLockActive: !isMobile && Boolean(wakeLock && !wakeLock.released),
      pointerLeftEdgeMs: now - edgeAt,
      idleDurationMs,
      idleGraceSeconds: policy.idleGraceSeconds,
      recentSwitchShortcutMs,
      allowScreenReaderMode,
    });

    if (classified.kind === 'EXEMPTION') {
      idleAtHide = idleDurationMs;
    } else {
      emitViolation(classified.violationType, classified.reason, { idleDurationMs });
    }
  };

  const onWindowBlur = () => {
    if (!running || stopped || allowScreenReaderMode) return;
    const now = Date.now();
    if (now < internalUiGraceUntil) return;

    if (blurTimeout) window.clearTimeout(blurTimeout);
    blurTimeout = window.setTimeout(() => {
      if (!running || stopped || document.hasFocus() || document.hidden) return;
      if (Date.now() < internalUiGraceUntil) return;
      const idleDurationMs = Date.now() - lastInteractionAt;
      const recentSwitchShortcutMs = lastSwitchShortcutAt !== null ? Date.now() - lastSwitchShortcutAt : null;

      const classified = classifyVisibilityLoss({
        desktopBlur: !isMobile,
        wakeLockActive: Boolean(wakeLock && !wakeLock.released),
        pointerLeftEdgeMs: now - edgeAt,
        idleDurationMs,
        idleGraceSeconds: policy.idleGraceSeconds,
        recentSwitchShortcutMs,
        allowScreenReaderMode,
      });

      if (classified.kind === 'EXEMPTION') {
        callbacks.onExemption(classified.exemptionType, classified.reason, idleDurationMs);
      } else {
        emitViolation(classified.violationType, 'Jendela ujian kehilangan fokus.', {
          idleDurationMs,
        });
      }
    }, 260);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    lastInteractionAt = Date.now();
    if (!running || stopped) return;

    const key = e.key.toLowerCase();
    const ctrlOrMeta = e.ctrlKey || e.metaKey;

    // Record switch shortcuts (Alt+Tab / Cmd+Tab / Meta) so idle exemption cannot be gamed
    if (e.altKey || e.metaKey || (e.ctrlKey && key === 'tab')) {
      lastSwitchShortcutAt = Date.now();
    }

    // Screenshot shortcuts (Desktop PrintScreen, macOS Cmd+Shift+3/4/5, Win+Shift+S)
    if (e.key === 'PrintScreen' || (e.metaKey && e.shiftKey && ['3', '4', '5', 's'].includes(key))) {
      e.preventDefault();
      callbacks.onScreenshotBlackout();
      emitViolation('SCREENSHOT_SHORTCUT', 'Pintasan tangkapan layar terdeteksi.');
      return;
    }

    // DevTools / View Source / Print / Save shortcuts
    if (policy.detectDevtools) {
      const isDevtoolsShortcut =
        e.key === 'F12' ||
        (ctrlOrMeta && e.shiftKey && ['i', 'j', 'c'].includes(key)) ||
        (ctrlOrMeta && ['u', 'p', 's'].includes(key));
      if (isDevtoolsShortcut) {
        e.preventDefault();
        emitViolation('DEVTOOLS_OR_SHORTCUT', `Pintasan terlarang (${e.key}) ditekan.`);
        return;
      }
    }

    // Clipboard shortcuts
    if (policy.blockClipboard && !allowScreenReaderMode && ctrlOrMeta && ['c', 'v', 'x'].includes(key)) {
      e.preventDefault();
      emitViolation('CLIPBOARD_BLOCKED', 'Pintasan salin/tempel diblokir selama ujian.');
    }
  };

  const onClipboardEvent = (e: Event) => {
    if (!running || stopped || !policy.blockClipboard || allowScreenReaderMode) return;
    e.preventDefault();
    emitViolation('CLIPBOARD_BLOCKED', `Aksi ${e.type} diblokir selama ujian.`);
  };

  const onContextMenu = (e: Event) => {
    if (!running || stopped || !policy.blockContextMenu) return;
    e.preventDefault();
    emitViolation('CONTEXT_MENU_BLOCKED', 'Menu klik kanan diblokir selama ujian.');
  };

  const onDragEvent = (e: Event) => {
    if (!running || stopped || !policy.blockClipboard) return;
    e.preventDefault();
  };

  const onOrientationChange = () => {
    lastOrientationChangeAt = Date.now();
    splitScreenSince = null;
  };

  const evaluateViewport = () => {
    if (!running || stopped) return;
    const now = Date.now();

    if (Math.abs(window.devicePixelRatio - lastDpr) > 0.05) {
      lastDpr = window.devicePixelRatio;
      lastDprChangeAt = now;
      splitScreenSince = null;
      return;
    }

    // Multi-monitor live check (Chromium)
    if (policy.detectMultiMonitor) {
      const isExtended = (window.screen as Screen & { isExtended?: boolean }).isExtended === true;
      if (isExtended) {
        emitViolation('MULTI_MONITOR_DETECTED', 'Layar eksternal terdeteksi terhubung.');
        return;
      }
    }

    const activeEl = document.activeElement;
    const isInputFocused =
      activeEl instanceof HTMLInputElement ||
      activeEl instanceof HTMLTextAreaElement ||
      activeEl?.getAttribute('contenteditable') === 'true';

    const check = classifyViewportAnomaly({
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      outerWidth: window.outerWidth,
      outerHeight: window.outerHeight,
      availWidth: window.screen.availWidth,
      availHeight: window.screen.availHeight,
      visualViewportHeight: window.visualViewport?.height ?? null,
      isInputFocused,
      sinceOrientationChangeMs: now - lastOrientationChangeAt,
      dprChangedRecently: now - lastDprChangeAt < 2500,
      isMobileTouch: isMobile,
      isFullscreenActive: isFullscreenActive(),
      detectSplitScreen: policy.detectSplitScreen,
      detectDevtools: policy.detectDevtools,
    });

    if (check.kind === 'VIOLATION') {
      if (splitScreenSince === null) {
        splitScreenSince = now;
      } else if (now - splitScreenSince >= 1500) {
        splitScreenSince = null;
        emitViolation(check.violationType, check.reason);
      }
    } else {
      splitScreenSince = null;
    }
  };

  const onStorageDuplicateCheck = (e: StorageEvent) => {
    if (!running || stopped) return;
    if (e.key === lsKey && e.newValue && e.newValue !== tabId) {
      emitViolation('DUPLICATE_TAB', 'Tab ujian ganda dibuka pada browser yang sama.');
    }
  };

  const onBeforeUnload = (e: BeforeUnloadEvent) => {
    if (!running || stopped) return;
    e.preventDefault();
    e.returnValue = '';
  };

  const onPopState = () => {
    if (!running || stopped) return;
    window.history.pushState({ karizmiExam: attemptId }, '', window.location.href);
  };

  return {
    start() {
      if (running || !guardActive) return;
      running = true;
      stopped = false;
      lastInteractionAt = Date.now();
      document.body.setAttribute('data-exam-active', 'true');

      void acquireWakeLock();
      if (isFullscreenActive()) enteredFullscreenAt = Date.now();

      window.addEventListener('pointerdown', onUserActivity, { passive: true });
      window.addEventListener('touchstart', onUserActivity, { passive: true });
      window.addEventListener('scroll', onUserActivity, { passive: true });
      window.addEventListener('input', onUserActivity, { passive: true });
      window.addEventListener('keydown', onKeyDown, true);
      window.addEventListener('blur', onWindowBlur);
      window.addEventListener('resize', evaluateViewport);
      window.addEventListener('orientationchange', onOrientationChange);
      window.screen.orientation?.addEventListener?.('change', onOrientationChange);
      window.addEventListener('storage', onStorageDuplicateCheck);
      window.addEventListener('beforeunload', onBeforeUnload);
      window.addEventListener('popstate', onPopState);

      document.documentElement.addEventListener('pointerleave', onPointerLeave);
      document.addEventListener('visibilitychange', onVisibilityChange);
      document.addEventListener('fullscreenchange', onFullscreenChange);
      document.addEventListener('webkitfullscreenchange', onFullscreenChange);
      document.addEventListener('copy', onClipboardEvent, true);
      document.addEventListener('cut', onClipboardEvent, true);
      document.addEventListener('paste', onClipboardEvent, true);
      document.addEventListener('contextmenu', onContextMenu, true);
      document.addEventListener('dragstart', onDragEvent, true);
      document.addEventListener('drop', onDragEvent, true);

      try {
        window.history.pushState({ karizmiExam: attemptId }, '', window.location.href);
      } catch {
        // Ignore in restricted history contexts
      }

      // Duplicate tab guard via BroadcastChannel + localStorage
      try {
        localStorage.setItem(lsKey, tabId);
      } catch {
        // Ignore
      }
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel(`karizmi-attempt-${attemptId}`);
        channel.onmessage = (ev) => {
          const msg = ev.data as { type?: string; tabId?: string } | null;
          if (!msg || !msg.tabId || msg.tabId === tabId) return;
          if (msg.type === 'HELLO') {
            channel?.postMessage({ type: 'ALIVE', tabId });
            emitViolation('DUPLICATE_TAB', 'Tab ujian ganda terdeteksi terbuka bersamaan.');
          } else if (msg.type === 'ALIVE') {
            emitViolation('DUPLICATE_TAB', 'Ujian sudah terbuka di tab lain pada perangkat ini.');
          }
        };
        channel.postMessage({ type: 'HELLO', tabId });
      }

      // DOM tampering / AI extension overlay detector
      if (policy.detectDomTampering && typeof MutationObserver !== 'undefined') {
        mutationObserver = new MutationObserver((mutations) => {
          if (!running || stopped) return;
          for (const m of mutations) {
            for (const node of m.addedNodes) {
              if (!(node instanceof HTMLElement)) continue;
              if (
                node.id === 'root' ||
                node.hasAttribute('data-radix-portal') ||
                node.hasAttribute('data-radix-popper-content-wrapper') ||
                node.hasAttribute('data-karizmi-safe') ||
                node.getAttribute('role') === 'dialog' ||
                node.tagName === 'STYLE' ||
                node.tagName === 'SCRIPT'
              ) {
                continue;
              }
              const tag = node.tagName.toLowerCase();
              const suspicious =
                tag === 'iframe' ||
                Boolean(node.shadowRoot) ||
                /chatgpt|claude|gemini|copilot|grammarly|monica|sider|merlin|quizlet|brainly|chegg/i.test(
                  `${node.id} ${node.className}`,
                );
              if (suspicious) {
                emitViolation(
                  'DOM_TAMPERING',
                  'Overlay ekstensi atau elemen asing terdeteksi pada halaman ujian.',
                );
                return;
              }
            }
          }
        });
        mutationObserver.observe(document.body, { childList: true });
      }

      viewportTimer = window.setInterval(evaluateViewport, 2000);
    },

    stop() {
      if (stopped) return;
      running = false;
      stopped = true;
      document.body.removeAttribute('data-exam-active');
      void releaseWakeLock();

      if (blurTimeout) window.clearTimeout(blurTimeout);
      if (viewportTimer) window.clearInterval(viewportTimer);
      mutationObserver?.disconnect();
      mutationObserver = null;
      channel?.close();
      channel = null;

      window.removeEventListener('pointerdown', onUserActivity);
      window.removeEventListener('touchstart', onUserActivity);
      window.removeEventListener('scroll', onUserActivity);
      window.removeEventListener('input', onUserActivity);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('resize', evaluateViewport);
      window.removeEventListener('orientationchange', onOrientationChange);
      window.screen.orientation?.removeEventListener?.('change', onOrientationChange);
      window.removeEventListener('storage', onStorageDuplicateCheck);
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('popstate', onPopState);

      document.documentElement.removeEventListener('pointerleave', onPointerLeave);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', onFullscreenChange);
      document.removeEventListener('copy', onClipboardEvent, true);
      document.removeEventListener('cut', onClipboardEvent, true);
      document.removeEventListener('paste', onClipboardEvent, true);
      document.removeEventListener('contextmenu', onContextMenu, true);
      document.removeEventListener('dragstart', onDragEvent, true);
      document.removeEventListener('drop', onDragEvent, true);
    },

    markInternalUiAction(durationMs = 800) {
      internalUiGraceUntil = Date.now() + durationMs;
    },

    async reenterFullscreen() {
      internalUiGraceUntil = Date.now() + 1000;
      const ok = await enterExamFullscreen();
      if (ok) {
        enteredFullscreenAt = Date.now();
        void acquireWakeLock();
      }
      return ok;
    },
  };
}
