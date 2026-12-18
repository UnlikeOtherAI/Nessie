import { requireNativeViewManager, requireOptionalNativeModule } from 'expo-modules-core'
import { Platform, StyleSheet } from 'react-native'
import type { NativeChatViewProps } from '../../modules/nessie-chat'
import { ADMIN_URL, APP_VARIANT } from '../app-variant'
import { nativeChatApiOrigin } from '../lib/native-chat-origin'

type Pages = {
  version: number
  returning(origin: string): boolean
  remember(origin: string, signedIn: boolean): void
}
const pages = Platform.OS === 'android' && APP_VARIANT.id === 'nessie'
  ? requireOptionalNativeModule<Pages>('NessieAndroidPages') : null
const origin = nativeChatApiOrigin(ADMIN_URL, process.env.EXPO_PUBLIC_CHAT_API_ORIGIN)
export const hasAndroidPages = Boolean(origin && pages?.version === 1)
export const returningToAndroid = () => Boolean(hasAndroidPages && origin && pages?.returning(origin))
export function rememberAndroidLaunch(signedIn: boolean) {
  if (hasAndroidPages && origin) pages?.remember(origin, signedIn)
}

let PagesView: ReturnType<typeof requireNativeViewManager<NativeChatViewProps>> | undefined

/** The grant stays in the native transport. A launch menu has no owner and can't make requests. */
export function AndroidPage(props: NativeChatViewProps) {
  const Surface = PagesView ??= requireNativeViewManager<NativeChatViewProps>('NessieAndroidPages')
  return <Surface style={StyleSheet.absoluteFill} {...props} />
}
