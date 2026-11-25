import { requireNativeViewManager } from 'expo-modules-core'
import type { StyleProp, ViewStyle } from 'react-native'

export type NativeChatAction = { owner: string; id: string; value: string }
export const loadNativeChatView = () => requireNativeViewManager<{
  owner: string
  palette: Record<string, string>
  style: StyleProp<ViewStyle>
  onAction: (event: { nativeEvent: NativeChatAction }) => void
}>('NessieChat')
