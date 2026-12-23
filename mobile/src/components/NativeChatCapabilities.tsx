import { useEffect } from 'react'
import { Platform } from 'react-native'
import { NATIVE_ADMIN_PAGES, NATIVE_DEV_SECTIONS, NATIVE_PROJECTS_SECTIONS } from '@nessie/screen-bar'
import { getChatModule, getChatScreen } from '../../modules/nessie-chat/platform'
import { ADMIN_URL, APP_VARIANT } from '../app-variant'
import { nativeChatApiOrigin } from '../lib/native-chat-origin'
import {
  nativeChatShellCapabilities, readNativeClientsSections, resolveChatPreviewEnabled, type NativeShellInfo,
} from '../lib/native-shell'
import type { NativeStackMessage } from '../lib/native-stack'
import { androidFamilySections, hasAndroidPages } from './AndroidPages'

export type ColumnBounds = { left: number; top: number; width: number; height: number }
export type Destination = {
  generation: string; key: string; address: string; parent: string | null; kind: 'chat' | 'menu' | 'web'
  depth?: number; clientsStack?: boolean; apiOrigin?: string
  // Older pages request this stack only for Clients in landscape and omit the column flag.
  clientsSplit?: boolean
}
export type Admission = {
  owner: string; path: string; generation: string; routeKey?: string; sheetFor?: string; hasSections?: boolean
}
export type Column = {
  generation?: string; routeKey?: string; kind: 'panel' | 'menu'; owner: string; epoch: number
  revision: number; json: string; bounds: ColumnBounds
}

export type Grant = {
  owner: string; path: string; generation: string; userId: string; token: string
  teamId: string; organizationId: string; apiOrigin: string; teamGoogleReviewURL?: string; sections?: string
}
export const chatApiOrigin = nativeChatApiOrigin(ADMIN_URL, process.env.EXPO_PUBLIC_CHAT_API_ORIGIN)
/**
 * Nessie Family is built from the same module as Nessie. It draws its own
 * sections with it (modules/nessie-chat/ios/Family, android/.../family) and
 * none of the work app's, so every work list below is empty in a family build.
 */
const familyApp = APP_VARIANT.id === 'family'
const installedChat = (APP_VARIANT.id === 'nessie' || familyApp) && chatApiOrigin ? getChatModule() : null
export const chatPreviewEnabled = resolveChatPreviewEnabled({
  installed: Boolean(installedChat && !hasAndroidPages),
  platform: Platform.OS,
  dev: __DEV__,
  releaseChannel: process.env.EXPO_PUBLIC_RELEASE_CHANNEL,
  envValue: process.env.EXPO_PUBLIC_NATIVE_CHAT_PREVIEW,
})
/**
 * The app presents the page's screens, web ones included, in a system navigation
 * stack (modules/nessie-chat/ios/PhoneStack.swift): every screen on an iPhone, the
 * detail beside its own list column on an iPad. The stack reduces the page's
 * messages itself, so they are handed to it one by one in the order they came.
 */
const hasNativeStack = Platform.OS === 'ios' && installedChat?.phoneStackVersion === 1
  && typeof installedChat.stackMessage === 'function'
/**
 * The Clients sections this build draws natively (modules/nessie-chat/ios/Clients).
 * Only a build with the native stack pushes them, so none are offered without it.
 */
const nativeClientsSections = !familyApp && hasNativeStack
  && (chatPreviewEnabled || typeof installedChat?.admitClients === 'function')
  ? readNativeClientsSections(installedChat?.clientsSections) : []
/**
 * The Dev screens this build draws natively: pushed by the same stack as Clients on iOS
 * (modules/nessie-chat/ios/DevRoute.swift), drawn over the page in Android's preview (android-ui/dev).
 */
const workSections = !familyApp
  && (nativeClientsSections.length > 0 || (Platform.OS === 'android' && chatPreviewEnabled))
const nativeDevSections = workSections ? readNativeClientsSections(installedChat?.devSections) : []
const nativeProjectsSections = workSections ? readNativeClientsSections(installedChat?.projectsSections) : []
export const androidPages = Boolean(hasAndroidPages && installedChat)
/**
 * The family screens this build draws natively: pushed in the system stack on
 * iOS, drawn as Compose pages on Android. The page hands over only these.
 */
const familyStack = Platform.OS === 'ios' && hasNativeStack && chatPreviewEnabled
const nativeFamilySections = !familyApp ? []
  : familyStack ? readNativeClientsSections(installedChat?.familySections)
    : androidPages ? readNativeClientsSections(androidFamilySections) : []
export const chatModule = chatPreviewEnabled || nativeClientsSections.length || androidPages ? installedChat : null
export const nativeChatCapabilities = (formFactor: NativeShellInfo['formFactor']) => ({
  androidPages: androidPages && formFactor !== 'ipad' ? 2 as const : false,
  ...nativeChatShellCapabilities({
    formFactor, chatPreview: chatPreviewEnabled, hasNativeStack,
    hasClientsLandscape: installedChat?.clientsLandscapeVersion === 1 && typeof installedChat.admitClients === 'function',
    nativeClients: nativeClientsSections, nativeDev: nativeDevSections,
    nativeProjects: nativeProjectsSections, chatApiOrigin,
  }),
  nativeFinance: familyApp ? [] : readNativeClientsSections(installedChat?.financeSections),
  ...(androidPages && !familyApp
    ? { nativeDev: [...NATIVE_DEV_SECTIONS], nativeProjects: [...NATIVE_PROJECTS_SECTIONS] } : {}),
  ...(chatModule?.adminScreen && !familyApp ? { nativeAdmin: Object.keys(NATIVE_ADMIN_PAGES) } : {}),
  nativeFamily: nativeFamilySections,
})
export const sendNativeStack = (message: NativeStackMessage): void => {
  if (hasNativeStack) chatModule?.stackMessage?.(JSON.stringify(message))
}
export const presentsCreation = (path: string) => {
  const clean = path.split('?')[0] ?? ''
  return clean === '/channels/new' || clean === '/compose/channel' || clean === '/compose/project'
    || clean === '/compose/ticket' || clean === '/compose/clients-contacts' || clean === '/compose/clients-list'
    || clean === '/compose/clients-channel' || clean === '/compose/clients-intro'
}
export const presentsSheet = (path: string) => path === '/account-menu' || presentsCreation(path)
export const Screen = chatModule ? getChatScreen() : null
export const hasCreationPresenter = Boolean(chatModule?.presentCreation && chatModule.addListener)

export function NativeCreationPresentation({ owner, palette }: { owner: string; palette: Record<string, string> }) {
  useEffect(() => { chatModule?.presentCreation?.(owner, palette) }, [owner, palette])
  return null
}
