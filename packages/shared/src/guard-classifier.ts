import type { ExemptionType, SecurityProfile, ViolationType, WebGuardPolicy } from './types.js';

export const VIOLATION_LABELS_ID: Record<ViolationType, string> = {
  FULLSCREEN_EXIT: 'Keluar dari layar penuh',
  TAB_OR_APP_SWITCH: 'Berpindah tab atau aplikasi',
  DUPLICATE_TAB: 'Membuka tab ujian ganda',
  CLIPBOARD_BLOCKED: 'Mencoba salin atau tempel',
  CONTEXT_MENU_BLOCKED: 'Membuka menu klik kanan',
  DEVTOOLS_OR_SHORTCUT: 'Pintasan terlarang atau DevTools',
  SPLIT_SCREEN_DETECTED: 'Layar terbagi atau jendela mengambang',
  SCREENSHOT_SHORTCUT: 'Pintasan tangkapan layar',
  DOM_TAMPERING: 'Overlay atau modifikasi halaman asing',
  MULTI_MONITOR_DETECTED: 'Layar tambahan terdeteksi',
  OFFLINE_VIOLATION_SYNCED: 'Pelanggaran saat perangkat offline',
};

export const EXEMPTION_LABELS_ID: Record<ExemptionType, string> = {
  IDLE_SCREEN_SLEEP: 'Layar mati karena diam (bukan pelanggaran)',
  VIRTUAL_KEYBOARD_RESIZE: 'Keyboard layar muncul',
  ORIENTATION_CHANGE: 'Perubahan rotasi layar',
  ZOOM_CHANGE: 'Pembesaran layar aksesibilitas',
  IOS_FULLSCREEN_UNSUPPORTED: 'Safari iPhone tanpa mode layar penuh',
  SCREEN_READER_ACCOMMODATION: 'Akomodasi pembaca layar',
};

export const PROFILE_LABELS_ID: Record<SecurityProfile, string> = {
  WEB_STRICT: 'Ketat (langsung kunci)',
  WEB_MODERATE: 'Moderat (1× peringatan)',
  WEB_PRACTICE: 'Latihan (tanpa kunci)',
};

export function getPresetWebGuardPolicy(profile: SecurityProfile): WebGuardPolicy {
  if (profile === 'WEB_PRACTICE') {
    return {
      maxViolationsBeforeLock: 0,
      idleGraceSeconds: 45,
      pauseTimerOnLock: false,
      requireFullscreen: false,
      blockClipboard: false,
      blockContextMenu: false,
      detectSplitScreen: false,
      detectDevtools: false,
      detectMultiMonitor: false,
      detectDomTampering: false,
      enableWatermark: false,
    };
  }

  if (profile === 'WEB_MODERATE') {
    return {
      maxViolationsBeforeLock: 2,
      idleGraceSeconds: 45,
      pauseTimerOnLock: false,
      requireFullscreen: true,
      blockClipboard: true,
      blockContextMenu: true,
      detectSplitScreen: true,
      detectDevtools: true,
      detectMultiMonitor: false,
      detectDomTampering: true,
      enableWatermark: true,
    };
  }

  // WEB_STRICT (default)
  return {
    maxViolationsBeforeLock: 1,
    idleGraceSeconds: 45,
    pauseTimerOnLock: false,
    requireFullscreen: true,
    blockClipboard: true,
    blockContextMenu: true,
    detectSplitScreen: true,
    detectDevtools: true,
    detectMultiMonitor: true,
    detectDomTampering: true,
    enableWatermark: true,
  };
}

export function mergeWebGuardPolicy(
  profile: SecurityProfile,
  custom?: Partial<WebGuardPolicy> | null,
): WebGuardPolicy {
  const base = getPresetWebGuardPolicy(profile);
  if (!custom) return base;
  return {
    maxViolationsBeforeLock:
      typeof custom.maxViolationsBeforeLock === 'number'
        ? custom.maxViolationsBeforeLock
        : base.maxViolationsBeforeLock,
    idleGraceSeconds:
      typeof custom.idleGraceSeconds === 'number'
        ? Math.max(15, Math.min(300, custom.idleGraceSeconds))
        : base.idleGraceSeconds,
    pauseTimerOnLock:
      typeof custom.pauseTimerOnLock === 'boolean' ? custom.pauseTimerOnLock : base.pauseTimerOnLock,
    requireFullscreen:
      typeof custom.requireFullscreen === 'boolean' ? custom.requireFullscreen : base.requireFullscreen,
    blockClipboard: typeof custom.blockClipboard === 'boolean' ? custom.blockClipboard : base.blockClipboard,
    blockContextMenu:
      typeof custom.blockContextMenu === 'boolean' ? custom.blockContextMenu : base.blockContextMenu,
    detectSplitScreen:
      typeof custom.detectSplitScreen === 'boolean' ? custom.detectSplitScreen : base.detectSplitScreen,
    detectDevtools: typeof custom.detectDevtools === 'boolean' ? custom.detectDevtools : base.detectDevtools,
    detectMultiMonitor:
      typeof custom.detectMultiMonitor === 'boolean' ? custom.detectMultiMonitor : base.detectMultiMonitor,
    detectDomTampering:
      typeof custom.detectDomTampering === 'boolean' ? custom.detectDomTampering : base.detectDomTampering,
    enableWatermark:
      typeof custom.enableWatermark === 'boolean' ? custom.enableWatermark : base.enableWatermark,
  };
}

export type VisibilityClassification =
  | { kind: 'EXEMPTION'; exemptionType: ExemptionType; reason: string }
  | { kind: 'VIOLATION'; violationType: ViolationType; reason: string };

/**
 * Classifies `document.hidden` / focus loss accurately so phones or laptops sleeping
 * after prolonged idle time are NEVER misclassified as cheating.
 */
export function classifyVisibilityLoss(input: {
  idleDurationMs: number;
  idleGraceSeconds: number;
  recentSwitchShortcutMs: number | null;
  desktopBlur?: boolean;
  wakeLockActive?: boolean;
  pointerLeftEdgeMs?: number | null;
  hiddenDurationMs?: number;
  allowScreenReaderMode?: boolean;
}): VisibilityClassification {
  const idleThresholdMs = Math.max(15, input.idleGraceSeconds) * 1000;
  const hadRecentSwitchKey = input.recentSwitchShortcutMs !== null && input.recentSwitchShortcutMs < 2000;

  const edge = input.pointerLeftEdgeMs != null && input.pointerLeftEdgeMs < 2000;
  const shortHide = input.hiddenDurationMs != null && input.hiddenDurationMs < 2000;
  if (
    !hadRecentSwitchKey &&
    !edge &&
    !shortHide &&
    !input.desktopBlur &&
    !input.wakeLockActive &&
    input.idleDurationMs >= idleThresholdMs
  ) {
    const idleSec = Math.round(input.idleDurationMs / 1000);
    return {
      kind: 'EXEMPTION',
      exemptionType: 'IDLE_SCREEN_SLEEP',
      reason: `Halaman tidak aktif setelah diam ${idleSec} detik.`,
    };
  }

  return {
    kind: 'VIOLATION',
    violationType: 'TAB_OR_APP_SWITCH',
    reason: 'Halaman ujian ditinggalkan saat sesi sedang aktif.',
  };
}

export type ViewportClassification =
  | { kind: 'NONE' }
  | { kind: 'EXEMPTION'; exemptionType: ExemptionType; reason: string }
  | { kind: 'VIOLATION'; violationType: ViolationType; reason: string };

/**
 * Distinguishes real split-screen or docked DevTools from legitimate mobile keyboards,
 * orientation rotations, and WCAG browser zoom (200%-400%).
 */
export function classifyViewportAnomaly(input: {
  innerWidth: number;
  innerHeight: number;
  outerWidth: number;
  outerHeight: number;
  availWidth: number;
  availHeight: number;
  visualViewportHeight?: number | null;
  isInputFocused: boolean;
  sinceOrientationChangeMs: number;
  dprChangedRecently: boolean;
  isMobileTouch: boolean;
  isFullscreenActive: boolean;
  detectSplitScreen: boolean;
  detectDevtools: boolean;
}): ViewportClassification {
  if (input.sinceOrientationChangeMs < 1200) {
    return {
      kind: 'EXEMPTION',
      exemptionType: 'ORIENTATION_CHANGE',
      reason: 'Perubahan orientasi layar perangkat.',
    };
  }

  if (input.dprChangedRecently) {
    return {
      kind: 'EXEMPTION',
      exemptionType: 'ZOOM_CHANGE',
      reason: 'Perubahan skala zoom aksesibilitas browser.',
    };
  }

  const widthRatio = input.availWidth > 0 ? input.innerWidth / input.availWidth : 1;
  const heightRatio = input.availHeight > 0 ? input.innerHeight / input.availHeight : 1;

  // Mobile virtual keyboard shrinks height while preserving horizontal width
  if (input.isMobileTouch && widthRatio >= 0.85) {
    const vvRatio =
      input.visualViewportHeight && input.availHeight > 0
        ? input.visualViewportHeight / input.availHeight
        : heightRatio;
    if (input.isInputFocused || vvRatio < 0.78) {
      return {
        kind: 'EXEMPTION',
        exemptionType: 'VIRTUAL_KEYBOARD_RESIZE',
        reason: 'Keyboard virtual pada perangkat sentuh terbuka.',
      };
    }
  }

  // Docked DevTools check on desktop (only when not mobile and outer dimensions exceed inner drastically)
  if (input.detectDevtools && !input.isMobileTouch && input.outerWidth > 0 && input.outerHeight > 0) {
    const widthGap = input.outerWidth - input.innerWidth;
    const heightGap = input.outerHeight - input.innerHeight;
    if (widthGap > 200 || heightGap > 240) {
      return {
        kind: 'VIOLATION',
        violationType: 'DEVTOOLS_OR_SHORTCUT',
        reason: 'Panel DevTools terdeteksi terbuka pada jendela browser.',
      };
    }
  }

  // Real split-screen or shrunken floating window (skip if fullscreen is active cleanly)
  if (
    input.detectSplitScreen &&
    !input.isFullscreenActive &&
    input.availWidth >= 320 &&
    input.availHeight >= 480
  ) {
    if (widthRatio < 0.72 || (!input.isMobileTouch && heightRatio < 0.65)) {
      return {
        kind: 'VIOLATION',
        violationType: 'SPLIT_SCREEN_DETECTED',
        reason: 'Jendela ujian diperkecil atau dalam mode layar terbagi.',
      };
    }
  }

  return { kind: 'NONE' };
}
