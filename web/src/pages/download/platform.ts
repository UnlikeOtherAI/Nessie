// Which computer the visitor is on, so the page leads with the download for it.
//
// Read in the browser after the prerendered page is adopted, never during
// render: the server cannot know, and the first render has to match its markup.

export type Platform = 'mac' | 'windows' | 'linux' | 'ios' | 'android' | 'other'

/** The two platforms the apps are built for; every other visitor is shown both. */
export type DesktopPlatform = 'mac' | 'windows'

export const isDesktopPlatform = (platform: Platform | null): platform is DesktopPlatform =>
  platform === 'mac' || platform === 'windows'

type NavigatorSignals = {
  maxTouchPoints?: number
  platform?: string
  userAgent?: string
  userAgentData?: { platform?: string }
}

export const detectPlatform = (signals: NavigatorSignals): Platform => {
  const agent = signals.userAgent ?? ''
  const named = `${signals.userAgentData?.platform ?? ''} ${signals.platform ?? ''}`
  if (/Android/i.test(agent)) return 'android'
  if (/iPhone|iPad|iPod/i.test(agent)) return 'ios'
  // An iPad asking for desktop sites calls itself a Mac; a Mac has no touch screen.
  if (/Mac/i.test(named) && (signals.maxTouchPoints ?? 0) > 1) return 'ios'
  if (/Mac/i.test(named) || /Macintosh/i.test(agent)) return 'mac'
  if (/Win/i.test(named) || /Windows/i.test(agent)) return 'windows'
  if (/Linux|X11|CrOS/i.test(`${named} ${agent}`)) return 'linux'
  return 'other'
}

/** `navigator.userAgentData` is not in every browser, nor in the DOM types. */
export type ArchitectureHints = {
  userAgentData?: { getHighEntropyValues?: (hints: string[]) => Promise<{ architecture?: string }> }
}

/**
 * Whether this Mac has an Intel processor, where the browser will say. Safari
 * and Firefox do not, and then the page leads with Apple silicon, which every
 * Mac sold since 2020 has, and keeps Intel beside it.
 */
export const detectIntelMac = async (signals: ArchitectureHints): Promise<boolean> => {
  try {
    const values = await signals.userAgentData?.getHighEntropyValues?.(['architecture'])
    return values?.architecture === 'x86'
  } catch {
    return false
  }
}
