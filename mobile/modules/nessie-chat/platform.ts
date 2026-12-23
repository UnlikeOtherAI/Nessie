import { requireOptionalNativeModule } from 'expo-modules-core'
import { Platform } from 'react-native'
import { loadNativeChatView, type NativeChatAction } from './index'

type ChatModule = {
  admit(grant: Record<string, string>, origin: string): void
  admitClients?(grant: Record<string, string>, origin: string): boolean
  retire(owner: string): void
  retireScope(generation: string): void
  accounts(owner: string, data: string): void
  adminScreen?(owner: string, wire: string): void
  sharedChannelsHomeVersion?: number
  /** One system navigation stack for every phone screen (ios/PhoneStack.swift). */
  phoneStackVersion?: number
  /** One message for that stack, in the order it happened (src/lib/native-stack.ts). */
  stackMessage?(json: string): void
  /** The iPad's sections and list column beside that stack (ios/PadColumns.swift). */
  padStackVersion?: number
  /** The Clients sections this build draws natively (ios/Clients/ClientsRoute.swift). */
  clientsSections?: string[]
  /** The Dev screens this build draws natively (ios/DevRoute.swift). */
  devSections?: string[]
  /** The Projects screens this build draws natively (ios/Projects/ProjectsRoute.swift). */
  projectsSections?: string[]
  financeSections?: string[]
  /** The Nessie Family screens this build draws natively (ios/Family/FamilyRoute.swift). */
  familySections?: string[]
  clientsLandscapeVersion?: number
  isSharedSessionPrepared?(origin: string): boolean
  prepareSharedSession?(site: string, origin: string): Promise<void>
  hasCachedHome?(origin: string): boolean
  clearCachedHome?(): void
  readStartupTheme?(): string | null
  saveStartupTheme?(json: string): void
  readStartupTabs?(): string | null
  saveStartupTabs?(json: string): void
  updateMorePalette?(palette: Record<string, string>): void
  presentMore?(request: string, palette: Record<string, string>): void
  presentCreation?(owner: string, palette: Record<string, string>): void
  addListener?(event: 'onMore', listener: (event: NativeMoreEvent) => void): { remove(): void }
  addListener?(event: 'onCreation', listener: (event: NativeChatAction) => void): { remove(): void }
  addListener?(event: 'onStatusInk', listener: () => void): { remove(): void }
  /** The message box's dictation, answered by the app's own engine (src/lib/native-chat-dictation.ts). */
  dictationVersion?: number
  dictationConnected?(connected: boolean): void
  dictationReply?(id: string, json: string): void
  dictationEvent?(json: string): void
  addListener?(event: 'onDictation', listener: (message: { id: string; command: string }) => void): { remove(): void }
}
export type NativeMoreEvent =
  | { type: 'select'; id: string }
  | { type: 'order'; ids: string[] }
  | { type: 'visibility'; visible: boolean }
const nativeChat = Platform.OS === 'ios' ? requireOptionalNativeModule<ChatModule>('NessieChat') : null
const isPad = Platform.OS === 'ios' && Platform.isPad
/** An iPad is offered the module only by a build that draws the iPad's own columns. */
export const getChatModule = () => nativeChat && (!isPad || nativeChat.padStackVersion === 1) ? nativeChat : null
export const getChatScreen = loadNativeChatView
