import { requireNativeViewManager } from 'expo-modules-core'
import type { StyleProp, ViewStyle } from 'react-native'

export type NativeChatAction = { owner: string; id: string; value: string; columnRevision?: number }
export const loadNativeChatView = () => requireNativeViewManager<{
  owner: string
  column?: string
  palette: Record<string, string>
  style: StyleProp<ViewStyle>
  onAction: (event: { nativeEvent: NativeChatAction }) => void
}>('NessieChat')
