import type { ScreenMessage } from './screen'

export type NativeTabSection = 'channels' | 'projects' | 'knowledge' | 'admin' | 'search'

const TAB_SECTIONS: ReadonlySet<string> = new Set([
  'channels', 'projects', 'knowledge', 'admin', 'search',
])

export const isNativeTabSection = (section: string | null): section is NativeTabSection =>
  section !== null && TAB_SECTIONS.has(section)

/** Older five-tab shells accept only their five section names in nessie:screen. */
export const nativeScreenForShell = (
  screen: ScreenMessage,
  previousTab: NativeTabSection,
  supportedSections: readonly string[] | undefined,
): ScreenMessage => {
  if (screen.section === 'finance' && !supportedSections?.includes('finance')) {
    // Finance is reached through Clients on installed shells with fixed tabs.
    return nativeScreenForShell({ ...screen, section: 'comms' }, previousTab, supportedSections)
  }
  if (screen.section !== 'comms' || supportedSections?.includes('comms')) return screen
  return { ...screen, section: previousTab }
}
