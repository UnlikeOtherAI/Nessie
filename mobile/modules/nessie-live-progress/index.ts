import { requireOptionalNativeModule } from 'expo-modules-core'

/** What the server is told about this phone. An iPhone is started through its token; Android needs none. */
export type LiveProgressPhone = { startToken?: string }

type NativeLiveProgressModule = {
  configure(apiOrigin: string): void
  phone(): Promise<LiveProgressPhone | null>
  clear(): Promise<void>
  clearOtherNotifications?(): Promise<void>
  addListener(event: 'onPhoneChange', listener: () => void): { remove(): void }
}

/**
 * Live progress on this phone (docs/standards/live-progress.md). The server
 * starts and updates it, and the native half shows it and reports back without
 * JavaScript. Null in a build that predates the module.
 */
export const nessieLiveProgress = requireOptionalNativeModule<NativeLiveProgressModule>('NessieLiveProgress')
