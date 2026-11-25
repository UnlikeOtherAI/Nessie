import { requireNativeViewManager } from 'expo-modules-core'
import type { ViewProps } from 'react-native'

export type NativeChatAction = { owner: string; id: string; value: string; columnRevision?: number; revision?: number }
export const loadNativeChatView = () => requireNativeViewManager<ViewProps & {
  owner: string
  teamPicker?: string
  navigation?: string
  panel?: string
  column?: string
  palette: Record<string, string>
  onAction: (event: { nativeEvent: NativeChatAction }) => void
}>('NessieChat')
