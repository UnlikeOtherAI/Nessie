import { useEffect } from 'react'
import { Platform } from 'react-native'
import { loadNativeChatView } from '../../modules/nessie-chat'
import { getChatModule } from '../../modules/nessie-chat/platform'
import { ADMIN_URL } from '../app-variant'
import { nativeChatApiOrigin } from '../lib/native-chat-origin'
import type { NativeStackMessage } from '../lib/native-stack'

export const chatApiOrigin = nativeChatApiOrigin(ADMIN_URL, process.env.EXPO_PUBLIC_CHAT_API_ORIGIN)

/** Nessie and Nessie Family draw their screens with one module, each its own (`Family`, `family` in it). */
export const chatModule = chatApiOrigin ? getChatModule() : null

/** One message for the iOS navigation stack (`PhoneStack.swift`), which reduces them in the order they come. */
export const sendNativeStack = (message: NativeStackMessage): void => {
  chatModule?.stackMessage?.(JSON.stringify(message))
}

/** The iOS view that draws the stack, or one sheet over it. Android's is `AndroidPage`. */
export const Screen = Platform.OS === 'ios' && chatModule ? loadNativeChatView() : null

const CREATION_FORMS: ReadonlySet<string> = new Set([
  '/channels/new', '/compose/channel', '/compose/project', '/compose/ticket', '/compose/website',
  '/compose/clients-contacts',
  '/compose/clients-list', '/compose/clients-channel', '/compose/clients-intro',
])

export const presentsCreation = (path: string): boolean => CREATION_FORMS.has(path.split('?')[0] ?? '')

export const hasCreationPresenter = Boolean(chatModule?.presentCreation)

/** UIKit draws the form itself. This only says that it is open, and in which colours. */
export function NativeCreationPresentation({ owner, palette }: { owner: string; palette: Record<string, string> }) {
  useEffect(() => { chatModule?.presentCreation?.(owner, palette) }, [owner, palette])
  return null
}
