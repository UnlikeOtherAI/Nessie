import { useEffect } from 'react'
import { requireNativeViewManager, requireOptionalNativeModule } from 'expo-modules-core'
import { BackHandler, Platform, StyleSheet } from 'react-native'
import type { NativeChatViewProps } from '../../modules/nessie-chat'
import { ADMIN_URL, APP_VARIANT } from '../app-variant'
import { nativeChatApiOrigin } from '../lib/native-chat-origin'
import { runPageConsent } from '../lib/android-consent'

type Pages = {
  returning(origin: string): boolean
  remember(origin: string, signedIn: boolean): void
  readAppearance(origin: string, key: string): string | null
  saveAppearance(origin: string, key: string, value: string): void
  consumePageBack(owner: string): boolean
  retireScope(generation: string): void
  /** Drops what this person wrote and did not send. iOS drops it with the session (ChatSessions.swift). */
  forgetPerson(userId: string): void
  finishConsent(owner: string, state: string, kind: string, url: string): void
  isLowRamDevice?(): boolean
  addListener?(event: 'onMemoryTrim', listener: (event: { level: number }) => void): { remove(): void }
}
const pages = Platform.OS === 'android' ? requireOptionalNativeModule<Pages>('NessieAndroidPages') : null
const origin = nativeChatApiOrigin(ADMIN_URL, process.env.EXPO_PUBLIC_CHAT_API_ORIGIN)
export const returningToAndroid = (): boolean => Boolean(origin && pages?.returning(origin))
export const readAndroidAppearance = (key: 'theme' | 'tabs'): string | null =>
  origin && pages ? pages.readAppearance(origin, key) : null
export function saveAndroidAppearance(key: 'theme' | 'tabs', json: string) {
  if (origin) pages?.saveAppearance(origin, key, json)
}
export const retireAndroidScope = (generation: string) => { pages?.retireScope(generation) }
export const forgetAndroidPerson = (userId: string) => { pages?.forgetPerson(userId) }
export function rememberAndroidLaunch(signedIn: boolean) {
  if (origin) pages?.remember(origin, signedIn)
}
export const isAndroidLowRamDevice = (): boolean => Boolean(pages?.isLowRamDevice?.())
export const onAndroidMemoryTrim = (listener: (level: number) => void): (() => void) => {
  const subscription = pages?.addListener?.('onMemoryTrim', ({ level }) => listener(level))
  return () => { subscription?.remove() }
}

let PagesView: ReturnType<typeof requireNativeViewManager<NativeChatViewProps>> | undefined

/** The grant stays in the native transport. A launch menu has no owner and can't make requests. */
export function AndroidPage(props: NativeChatViewProps) {
  const Surface = PagesView ??= requireNativeViewManager<NativeChatViewProps>('NessieAndroidPages')
  const { owner, presented } = props
  useEffect(() => {
    if (!presented || !owner || !pages) return undefined
    // A presented page registers after the shell's own handler (`useShellEvents`). React Native
    // asks the most recent listener first and continues only if it declines.
    const listener = BackHandler.addEventListener('hardwareBackPress', () => pages.consumePageBack(owner))
    return () => listener.remove()
  }, [owner, presented])
  return <Surface style={StyleSheet.absoluteFill} {...props} onAction={event => {
    const { owner, id, value } = event.nativeEvent
    if (id !== 'connector-consent') return props.onAction(event)
    if (owner !== props.owner) return
    void runPageConsent(value, APP_VARIANT.id === 'family' ? 'family' : 'nessie', (state, result) => {
      pages?.finishConsent(owner, state, result.kind, result.callbackUrl)
    })
  }} />
}
