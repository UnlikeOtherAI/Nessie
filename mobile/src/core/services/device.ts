import { AppState, Platform } from 'react-native'
import { requireOptionalNativeModule } from 'expo-modules-core'
import * as WebBrowser from 'expo-web-browser'
import { getChatModule } from '../../../modules/nessie-chat/platform'
import { nessieLiveProgress } from '../../../modules/nessie-live-progress'
import { computerLink } from '../../../modules/nessie-phone-keyboard'
import { USAGE_ENDPOINTS, type UsageBatch } from '../../../../admin/src/lib/product-usage'
import { detectedTimeZone } from '../../../../admin/src/lib/time-zones'
import { forgetAndroidPerson } from '../../components/AndroidPages'
import {
  dismissNativeNotificationCards, getNativePushRegistration, reconcileNativeAttentionPresentation, stopNativePush,
  subscribeToPushTokenChanges,
} from '../../lib/push-notifications'
import { systemClock } from '../session/store'
import type { OpenSocket } from './activity'
import type { Front } from './pulse'
import type { PushSource } from './push'

export const wait = (milliseconds: number): Promise<void> =>
  new Promise(resolve => { setTimeout(resolve, milliseconds) })

/** The system can start the app behind others, for a push. One a person starts is still `inactive` on iOS here. */
export const deviceFront: Front = { clock: systemClock, inFront: () => AppState.currentState !== 'background' }

/** The guides on the website, in the system's own browser view. Somebody who cannot sign in can still read them. */
export const openGuides = async (): Promise<void> => { await WebBrowser.openBrowserAsync('https://nessie.works/docs') }

export const deviceZone = detectedTimeZone

/** The number on the app's icon. The function reports its own faults. */
export const showOnIcon = (total: number): void => { void reconcileNativeAttentionPresentation(total) }

/** The product counts go nowhere from a development build, unless it names a collector. */
export const usageEndpoint = process.env.EXPO_PUBLIC_PRODUCT_ANALYTICS_ENDPOINT ?? (__DEV__ ? '' : USAGE_ENDPOINTS[0])

export const sendUsage = async (endpoint: string, batch: UsageBatch, signal: AbortSignal): Promise<void> => {
  const response = await fetch(endpoint, {
    method: 'POST', body: JSON.stringify(batch), headers: { 'content-type': 'application/json' },
    credentials: 'omit', signal,
  })
  if (!response.ok) throw new Error('The collector refused the product counts.')
}

/** Android's permission dialog pauses Compose, so the first screen is drawn before it opens. */
const FIRST_SCREEN_MS = 1500

export const devicePush: PushSource = {
  read: async () => {
    if (Platform.OS === 'android') await wait(FIRST_SCREEN_MS)
    return getNativePushRegistration()
  },
  onChange: subscribeToPushTokenChanges,
  giveUp: stopNativePush,
}

const chat = getChatModule()

/** The ring screen (`Calls/CallRingCenter.swift`, `calls/IncomingCallCenter.kt`). Null without the native half. */
export const ringForCall = chat
  ? (callId: string, channelId: string): void => { chat.presentIncomingCall(callId, channelId) } : null

let nextSocketId = 0

/**
 * Opens the person's activity WebSocket. On Android this uses `NessieAndroidChat`'s OkHttp client
 * so React Native's `WebSocketModule` never invokes the system WebView CookieManager (which loads
 * Chromium permanently into the main process).
 */
export const openActivitySocket: OpenSocket = (url, events) => {
  if (Platform.OS === 'android' && chat?.socketOpen && chat.socketSend && chat.socketClose) {
    const id = String(++nextSocketId)
    let closed = false
    const subscription = chat.addListener('onSocket', message => {
      if (message.id !== id || closed) return
      if (message.type === 'open') events.open()
      else if (message.type === 'message') events.message(message.data ?? '')
      else if (message.type === 'close') {
        closed = true
        subscription.remove()
        events.close()
      }
    })
    chat.socketOpen(id, url)
    return {
      send: data => { if (!closed) chat.socketSend?.(id, data) },
      close: () => {
        if (closed) return
        closed = true
        subscription.remove()
        chat.socketClose?.(id)
      },
    }
  }
  const socket = new WebSocket(url)
  socket.onopen = () => events.open()
  socket.onmessage = event => events.message(event.data)
  socket.onclose = () => events.close()
  return socket
}

/**
 * What a person left on this phone beyond their session: the native half's lists are `PersonStore.swift` and
 * `PersonStore.kt`. What they had read goes with the session (`ScreenGrants.end`). Every store of the app is on the
 * list of `scripts/lint-person-stores.mjs`, with how it is emptied.
 */
export const forgetPersonHere = async (userId: string): Promise<void> => {
  await Promise.all([dismissNativeNotificationCards(), nessieLiveProgress?.clear()])
  // Last, because it is the one that can fail: whoever called tries again at the next start.
  if (Platform.OS === 'ios') chat?.forgetPerson?.(userId)
  else forgetAndroidPerson(userId)
}

const dictation = requireOptionalNativeModule<{
  request(action: string, value: string, session: string): Promise<string>
}>('NessieDictation')

/** What the phone keeps for whoever holds it: the texts they dictated and the computer they type on. */
export const forgetSharedHere = async (): Promise<void> => {
  await Promise.all([dictation?.request('clearHistory', '', ''), computerLink?.forget()])
}
