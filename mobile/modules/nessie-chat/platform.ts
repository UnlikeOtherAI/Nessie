import { requireOptionalNativeModule } from 'expo-modules-core'
import { Platform } from 'react-native'
import { loadNativeChatView, type NativeChatAction } from './index'

type ChatModule = {
  admit(grant: Record<string, string>, origin: string): void
  retire(owner: string): void
  retireScope(generation: string): void
  accounts(owner: string, data: string): void
  clientsPagesVersion?: number
  supportsClientsPage?(route: string): boolean
  sharedChannelsHomeVersion?: number
  prepareSharedSession?(site: string, origin: string): Promise<void>
  updateMorePalette?(palette: Record<string, string>): void
  presentMore?(request: string, palette: Record<string, string>): void
  presentCreation?(owner: string, palette: Record<string, string>): void
  addListener?(event: 'onMore', listener: (event: NativeMoreEvent) => void): { remove(): void }
  addListener?(event: 'onCreation', listener: (event: NativeChatAction) => void): { remove(): void }
  addListener?(event: 'onStatusInk', listener: () => void): { remove(): void }
}
export type NativeMoreEvent =
  | { type: 'select'; id: string }
  | { type: 'order'; ids: string[] }
  | { type: 'visibility'; visible: boolean }
export const getChatModule = () => Platform.OS === 'ios' && !Platform.isPad
  ? requireOptionalNativeModule<ChatModule>('NessieChat') : null
export const getClientsModule = () => Platform.OS === 'ios'
  ? requireOptionalNativeModule<ChatModule>('NessieChat') : null
export const getChatScreen = loadNativeChatView
