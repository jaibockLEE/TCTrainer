// Which device/mode is this? Used for iPhone-specific audio decisions. Inputs are injectable for tests.

export interface PlatformEnv {
  userAgent: string
  platform: string
  maxTouchPoints: number
  /** Safari's non-standard `navigator.standalone` (true for a home-screen app). */
  navigatorStandalone: boolean | undefined
  /** `matchMedia('(display-mode: standalone)')`. */
  displayModeStandalone: boolean
}

export function currentEnv(): PlatformEnv {
  if (typeof navigator === 'undefined') return { userAgent: '', platform: '', maxTouchPoints: 0, navigatorStandalone: undefined, displayModeStandalone: false }
  let displayModeStandalone = false
  try { displayModeStandalone = !!window.matchMedia?.('(display-mode: standalone)').matches } catch { /* ignore */ }
  return {
    userAgent: navigator.userAgent ?? '',
    platform: navigator.platform ?? '',
    maxTouchPoints: navigator.maxTouchPoints ?? 0,
    navigatorStandalone: (navigator as unknown as { standalone?: boolean }).standalone,
    displayModeStandalone,
  }
}

/** iPhone, iPod, iPad (including iPadOS, which reports a Mac user agent but has a touch screen). */
export function isIos(env: PlatformEnv = currentEnv()): boolean {
  return /iPad|iPhone|iPod/.test(env.userAgent) || (env.platform === 'MacIntel' && env.maxTouchPoints > 1)
}

export function isStandalone(env: PlatformEnv = currentEnv()): boolean {
  return env.navigatorStandalone === true || env.displayModeStandalone
}

/** An iPhone/iPad app added to the home screen. */
export function isIosStandalone(env: PlatformEnv = currentEnv()): boolean {
  return isIos(env) && isStandalone(env)
}
