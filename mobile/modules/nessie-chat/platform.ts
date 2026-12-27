import { requireOptionalNativeModule } from 'expo-modules-core'
import { Platform } from 'react-native'
import type { NativeChatAction } from './index'

/**
 * The native half of the app's screens: `NessieChatModule.swift` and `NessieChatModule.kt`. What only one
 * platform has is optional.
 */
export type ChatModule = {
  admit(grant: Record<string, string>, origin: string): void
  retire(owner: string): void
  /** One person's session in one team is over: its screens go, and what they had read with them. */
  retireScope(generation: string): void
  /** The only teams whose reads may stay on the device (docs/standards/native-delta-cache.md). */
  keepReads(origin: string, userId: string, teams: { organizationId: string; teamId: string }[]): void
  accounts(owner: string, data: string): void
  /** The Nessie assistant and a page's help, as `AssistantState` (src/core/services/assistant.ts). */
  assistant(state: string): void
  /** Opens the ring screen of a call. Native reads the call again first, and rings only while it does. */
  presentIncomingCall(callId: string, channelId: string): void
  /** One message for the iOS navigation stack, in the order it happened (src/lib/native-stack.ts). */
  stackMessage?(json: string): void
  hasCachedHome?(origin: string): boolean
  /** `keepsReads` when the session goes on in another team: `keepReads` decides then whose reads stay. */
  clearCachedHome?(keepsReads: boolean): void
  /** Drops what this person wrote, chose and did not send (`PersonStore.swift`). Android: `NessieAndroidPages`. */
  forgetPerson?(userId: string): void
  readStartupTheme?(): string | null
  saveStartupTheme?(json: string): void
  readStartupTabs?(): string | null
  saveStartupTabs?(json: string): void
  /** Whether the device is dark. `Appearance` answers for the window, which has the theme's side. iOS only. */
  readSystemDark?(): boolean | null
  updateMorePalette?(palette: Record<string, string>): void
  presentMore?(request: string, palette: Record<string, string>): void
  presentCreation?(owner: string, palette: Record<string, string>): void
  /** The message box's dictation, answered by the app's own engine (src/lib/native-chat-dictation.ts). */
  dictationConnected(connected: boolean): void
  dictationReply(id: string, json: string): void
  dictationEvent(json: string): void
  /** Pages made elsewhere, read by JavaScript for the native screens (src/core/services/drawing/service.ts). */
  drawingConnected?(connected: boolean): void
  drawingReply?(id: string, json: string): void
  /**
   * Photographs the screen for the Feedback page of this session (`ShakeReport` on both platforms). False when
   * nothing may be photographed: a secret, a sheet or a dialog is up.
   */
  takeScreenshot(generation: string): Promise<boolean>
  /** Android asks for the text of a team recording here. iOS asks the server itself. */
  transcribeTeamSegment?(id: string, pcm: string): Promise<string>
  /** Pure-OkHttp WebSocket bridge on Android so ActivityFeed avoids RN WebSocketModule/CookieManager. */
  socketOpen?(id: string, url: string): void
  socketSend?(id: string, data: string): void
  socketClose?(id: string): void
  addListener(event: 'onMore', listener: (event: NativeMoreEvent) => void): { remove(): void }
  addListener(event: 'onCreation', listener: (event: NativeChatAction) => void): { remove(): void }
  addListener(event: 'onStatusInk', listener: () => void): { remove(): void }
  /** The device went light or dark. iOS only. */
  addListener(event: 'onSystemAppearance', listener: () => void): { remove(): void }
  addListener(event: 'onDictation', listener: (message: { id: string; command: string }) => void): { remove(): void }
  /** The device was shaken, and what is on screen may be photographed. */
  addListener(event: 'onShake', listener: () => void): { remove(): void }
  addListener(event: 'onDrawing', listener: (message: { id: string; request: string }) => void): { remove(): void }
  addListener(event: 'onSocket', listener: (message: { id: string; type: string; data?: string }) => void): {
    remove(): void
  }
}
export type NativeMoreEvent =
  | { type: 'select'; id: string }
  | { type: 'order'; ids: string[] }
  | { type: 'visibility'; visible: boolean }

const chatModule = requireOptionalNativeModule<ChatModule>(Platform.OS === 'ios' ? 'NessieChat' : 'NessieAndroidChat')
export const getChatModule = (): ChatModule | null => chatModule
