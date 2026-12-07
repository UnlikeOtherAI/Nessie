import { getChatModule, type NativeMoreEvent } from '../../modules/nessie-chat/platform'
import { ADMIN_URL } from '../app-variant'
import { useEffect, useState } from 'react'
import type { TabDef } from '../lib/tabs'
import { chatApiOrigin, chatPreviewEnabled } from './NativeChatPreview'

const homeModule = chatPreviewEnabled && process.env.EXPO_PUBLIC_NATIVE_CHANNELS_HOME !== '0' ? getChatModule() : null
export const nativeChannelsHomeEnabled = homeModule?.sharedChannelsHomeVersion === 1 && Boolean(chatApiOrigin)
export function useSharedSessionReady() {
  const [ready, setReady] = useState(
    () => !nativeChannelsHomeEnabled || !chatApiOrigin
      || homeModule?.isSharedSessionPrepared?.(chatApiOrigin) === true,
  )
  useEffect(() => {
    if (ready) return
    if (nativeChannelsHomeEnabled && chatApiOrigin) {
      void Promise.resolve(homeModule?.prepareSharedSession?.(ADMIN_URL, chatApiOrigin))
        .catch(() => undefined).then(() => setReady(true))
    }
  }, [ready])
  return ready
}

/** The native More sheet: every section, tap to open, drag to reorder the tab bar. */
const moreModule = nativeChannelsHomeEnabled && homeModule?.presentMore && homeModule.addListener ? homeModule : null
export const updateNativeMorePalette = (palette: Record<string, string>) => moreModule?.updateMorePalette?.(palette)
export const nativeMoreEnabled = Boolean(moreModule)
export const presentNativeMore = (
  tabs: readonly TabDef[], index: number, barCount: number, palette: Record<string, string>,
): void => {
  const sections = tabs.map(tab => ({ id: tab.key, title: tab.title, symbol: tab.sfSymbol }))
  moreModule?.presentMore?.(JSON.stringify({ sections, barCount, selected: tabs[index]?.key ?? null }), palette)
}
export const onNativeMore = (listener: (event: NativeMoreEvent) => void): (() => void) => {
  const subscription = moreModule?.addListener?.('onMore', listener)
  return () => subscription?.remove()
}
