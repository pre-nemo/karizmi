import { classifyViewportAnomaly, type SecurityProfile } from '@karizmi/shared';
import { testIndexedDbAvailable } from './indexeddb';

export interface PureWebPreflightPayload {
  profile: SecurityProfile;
  adapterVersion: string;
  platform: 'WEB' | 'WEB_MOBILE' | 'WEB_IOS_SAFARI';
  browserInfo: string;
  indexedDbAvailable: boolean;
  online: boolean;
  viewportWidth: number;
  viewportHeight: number;
  fullscreenSupported: boolean;
  wakeLockSupported: boolean;
  isMultiMonitor: boolean;
  devtoolsSuspected: boolean;
}

export function isFullscreenSupported(): boolean {
  if (typeof document === 'undefined') return false;
  const docEl = document.documentElement as HTMLElement & {
    webkitRequestFullscreen?: () => Promise<void> | void;
  };
  return Boolean(docEl.requestFullscreen || docEl.webkitRequestFullscreen);
}

export function isTouchMobileDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(pointer: coarse)').matches ||
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
  );
}

export async function collectPreflightPayload(
  profile: SecurityProfile,
): Promise<PureWebPreflightPayload> {
  const ua = navigator.userAgent || 'Unknown Browser';
  const indexedDbAvailable = await testIndexedDbAvailable();
  const fullscreenSupported = isFullscreenSupported();
  const isMobile = isTouchMobileDevice();
  const isIosPhone = /iPhone|iPod/i.test(ua) && !fullscreenSupported;

  const platform: PureWebPreflightPayload['platform'] = isIosPhone
    ? 'WEB_IOS_SAFARI'
    : isMobile
      ? 'WEB_MOBILE'
      : 'WEB';

  const screenExt = (window.screen as Screen & { isExtended?: boolean }).isExtended === true;

  const devtoolsCheck = classifyViewportAnomaly({
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    outerWidth: window.outerWidth,
    outerHeight: window.outerHeight,
    availWidth: window.screen.availWidth,
    availHeight: window.screen.availHeight,
    visualViewportHeight: window.visualViewport?.height ?? null,
    isInputFocused: false,
    sinceOrientationChangeMs: 10_000,
    dprChangedRecently: false,
    isMobileTouch: isMobile,
    isFullscreenActive: Boolean(document.fullscreenElement),
    detectSplitScreen: false,
    detectDevtools: true,
  });

  return {
    profile,
    adapterVersion: 'karizmi-web-guard/2.0',
    platform,
    browserInfo: ua.slice(0, 220),
    indexedDbAvailable,
    online: navigator.onLine,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    fullscreenSupported,
    wakeLockSupported: typeof navigator !== 'undefined' && 'wakeLock' in navigator,
    isMultiMonitor: screenExt,
    devtoolsSuspected:
      devtoolsCheck.kind === 'VIOLATION' && devtoolsCheck.violationType === 'DEVTOOLS_OR_SHORTCUT',
  };
}
