import { describe, expect, it } from 'vitest'
import { isIos, isIosStandalone, isStandalone, type PlatformEnv } from './platform'
import { recognitionEnabled } from './voice'
import { getSettings } from './settings'

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36'
const env = (o: Partial<PlatformEnv>): PlatformEnv => ({ userAgent: '', platform: '', maxTouchPoints: 0, navigatorStandalone: undefined, displayModeStandalone: false, ...o })

describe('platform detection', () => {
  it('iPhone home-screen app: via navigator.standalone or display-mode', () => {
    expect(isIosStandalone(env({ userAgent: IPHONE, navigatorStandalone: true }))).toBe(true)
    expect(isIosStandalone(env({ userAgent: IPHONE, displayModeStandalone: true }))).toBe(true)
  })
  it('iPhone in a Safari tab is not standalone', () => {
    expect(isIosStandalone(env({ userAgent: IPHONE, navigatorStandalone: false }))).toBe(false)
    expect(isIos(env({ userAgent: IPHONE }))).toBe(true)
  })
  it('iPadOS (Mac user agent, touch screen) counts as iOS; a real Mac does not', () => {
    expect(isIos(env({ userAgent: MAC, platform: 'MacIntel', maxTouchPoints: 5 }))).toBe(true)
    expect(isIos(env({ userAgent: MAC, platform: 'MacIntel', maxTouchPoints: 0 }))).toBe(false)
  })
  it('an installed Android or desktop PWA is standalone but not iOS standalone', () => {
    expect(isStandalone(env({ userAgent: ANDROID, displayModeStandalone: true }))).toBe(true)
    expect(isIosStandalone(env({ userAgent: ANDROID, displayModeStandalone: true }))).toBe(false)
  })
})

describe('recognitionEnabled', () => {
  it('needs both a recogniser in the browser and the setting on', () => {
    expect(recognitionEnabled(true, true)).toBe(true)
    expect(recognitionEnabled(true, false)).toBe(false) // tones only
    expect(recognitionEnabled(false, true)).toBe(false)
    expect(recognitionEnabled(false, false)).toBe(false)
  })
})

describe('settings defaults', () => {
  it('mixAudio is on; the voice word check is on outside an iPhone home-screen app', () => {
    expect(getSettings().mixAudio).toBe(true)
    expect(getSettings().voiceWordCheck).toBe(!isIosStandalone())
  })
  it('the default flips to off for an iPhone home-screen app', () => {
    // Same expression settings.ts uses for the default.
    expect(!isIosStandalone(env({ userAgent: IPHONE, navigatorStandalone: true }))).toBe(false)
    expect(!isIosStandalone(env({ userAgent: IPHONE }))).toBe(true)
    expect(!isIosStandalone(env({ userAgent: ANDROID, displayModeStandalone: true }))).toBe(true)
  })
})
