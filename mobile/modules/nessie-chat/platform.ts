import { requireOptionalNativeModule } from 'expo-modules-core'
import { Platform } from 'react-native'
import { loadNativeChatView } from './index'

type ChatModule = {
  admit(grant: Record<string, string>, origin: string): void
  retire(owner: string): void
  retireScope(generation: string): void
  accounts(owner: string, data: string): void
}
export const getChatModule = () => Platform.OS === 'ios' && !Platform.isPad
  ? requireOptionalNativeModule<ChatModule>('NessieChat') : null
export const getChatScreen = loadNativeChatView
