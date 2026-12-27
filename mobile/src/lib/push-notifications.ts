import AsyncStorage from '@react-native-async-storage/async-storage'
import * as Application from 'expo-application'
import Constants from 'expo-constants'
import * as Notifications from 'expo-notifications'
import type { DevicePushToken } from 'expo-notifications'
import { Platform } from 'react-native'
import { nessieLiveProgress, type LiveProgressPhone } from '../../modules/nessie-live-progress'
import { reportMobileFault } from './error-reporting'
import { createPushTapConsumer, pushResponseKey } from './push-response'

const CALL_PUSH_CATEGORY = 'incoming-calls'
const CALL_PUSH_PROTOCOL_VERSION = '1'

export type NativePushRegistration = {
  platform: 'ios' | 'android'
  token: string
  appVersion?: string
  apnsEnvironment?: 'sandbox' | 'production'
  /** Absent where this phone cannot show live progress, or the person switched it off in the system. */
  liveProgress?: LiveProgressPhone
}

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
})

const nativePlatform = (): NativePushRegistration['platform'] | null => {
  if (Platform.OS === 'ios') return 'ios'
  if (Platform.OS === 'android') return 'android'
  return null
}

const configureAndroidPushChannel = async (): Promise<void> => {
  if (Platform.OS !== 'android') return
  await Promise.all([
    Notifications.setNotificationChannelAsync('nessie-messages', {
      name: 'Messages',
      importance: Notifications.AndroidImportance.HIGH,
      sound: 'default',
      showBadge: true,
      vibrationPattern: [0, 250, 250, 250],
    }),
    Notifications.setNotificationChannelAsync(CALL_PUSH_CATEGORY, {
      name: 'Incoming calls',
      importance: Notifications.AndroidImportance.MAX,
      sound: 'default',
      showBadge: true,
      vibrationPattern: [0, 400, 200, 400, 200, 400],
    }),
  ])
}

const configureCallPushCategory = async (): Promise<void> => {
  if (Platform.OS !== 'ios') return
  await Notifications.setNotificationCategoryAsync(CALL_PUSH_CATEGORY, [])
}

const appVersion = (): string | undefined => {
  const version = Constants.expoConfig?.version
  return typeof version === 'string' && version.length > 0 ? version : undefined
}

const registrationFromDeviceToken = async (
  deviceToken: DevicePushToken,
): Promise<NativePushRegistration | null> => {
  if (deviceToken.type !== 'ios' && deviceToken.type !== 'android') return null
  if (typeof deviceToken.data !== 'string' || deviceToken.data.length === 0) return null

  const nativeApnsEnvironment = deviceToken.type === 'ios'
    ? await Application.getIosPushNotificationServiceEnvironmentAsync()
    : null
  const liveProgress = await nessieLiveProgress?.phone()
  return {
    platform: deviceToken.type,
    token: deviceToken.data,
    appVersion: appVersion(),
    ...(nativeApnsEnvironment === 'development' || nativeApnsEnvironment === 'production'
      ? { apnsEnvironment: nativeApnsEnvironment === 'development' ? 'sandbox' : 'production' }
      : {}),
    ...(liveProgress ? { liveProgress } : {}),
  }
}

// Don't prompt on the next launch after a refusal. Android settings can still
// enable notifications, in which case registration always proceeds.
const ANDROID_PUSH_DECLINED = 'nessie.android.push.declined.v1'
let androidPromptShown = false

/**
 * Requests notification permission and returns the raw APNs/FCM device token.
 * Nessie sends directly to APNs/FCM, so this deliberately never requests an
 * Expo Push token.
 */
export const getNativePushRegistration = async (): Promise<NativePushRegistration | null> => {
  const platform = nativePlatform()
  if (!platform) return null

  await Promise.all([
    configureAndroidPushChannel().catch((error) => reportMobileFault('push_channel_failed', error)),
    configureCallPushCategory().catch((error) => reportMobileFault('push_category_failed', error)),
  ])

  try {
    let permissions = await Notifications.getPermissionsAsync()
    if (!permissions.granted && permissions.canAskAgain && !androidPromptShown) {
      if (platform === 'android') {
        androidPromptShown = true
        if (await AsyncStorage.getItem(ANDROID_PUSH_DECLINED) === '1') return null
      }
      permissions = await Notifications.requestPermissionsAsync()
      if (platform === 'android' && !permissions.granted && permissions.status === 'denied') {
        await AsyncStorage.setItem(ANDROID_PUSH_DECLINED, '1')
      }
    }
    if (!permissions.granted) return null
  } catch (error) {
    reportMobileFault('push_permission_failed', error)
    return null
  }

  try {
    const registration = await registrationFromDeviceToken(await Notifications.getDevicePushTokenAsync())
    if (!registration) reportMobileFault('push_token_failed')
    return registration
  } catch (error) {
    reportMobileFault('push_token_failed', error)
    return null
  }
}

/** Registers a rolled APNs/FCM token before the old installation token dies, and what live progress needs beside it. */
export const subscribeToPushTokenChanges = (
  onRegistration: (registration: NativePushRegistration) => void,
): (() => void) => {
  const register = (deviceToken: DevicePushToken): Promise<void> => registrationFromDeviceToken(deviceToken)
    .then((registration) => {
      if (registration) onRegistration(registration)
      else reportMobileFault('push_token_failed')
    })
  const failed = (error: unknown): void => reportMobileFault('push_token_failed', error)
  const token = Notifications.addPushTokenListener((deviceToken) => { register(deviceToken).catch(failed) })
  const phone = nessieLiveProgress?.addListener('onPhoneChange', () => {
    void (async () => {
      const { granted } = await Notifications.getPermissionsAsync()
      if (granted) await register(await Notifications.getDevicePushTokenAsync())
    })().catch(failed)
  })
  return () => { token.remove(); phone?.remove() }
}

/**
 * Gives this installation's token up: nothing the server still sends to it
 * arrives. `getNativePushRegistration` asks the system for one again.
 */
export const stopNativePush = (): Promise<void> => Notifications.unregisterForNotificationsAsync()

/** Android would take live progress along with the messages, and that goes on while the app is open. */
const clearCards = (): Promise<unknown> =>
  nessieLiveProgress?.clearOtherNotifications?.() ?? Notifications.dismissAllNotificationsAsync()

/** Native presentation only; the API remains the authoritative attention state. */
export const reconcileNativeAttentionPresentation = async (total: number): Promise<void> => {
  if (Platform.OS === 'ios' || Platform.OS === 'android') {
    const count = Math.max(0, Math.floor(total))
    // For a count of zero, Expo clears every notification of the app on Android.
    await (count === 0 && Platform.OS === 'android' ? clearCards() : Notifications.setBadgeCountAsync(count))
      .catch((error: unknown) => reportMobileFault('push_clear_failed', error))
  }
}

/** Clear cards once the user is actively looking at Nessie, never durable state. */
export const dismissNativeNotificationCards = async (): Promise<void> => {
  await clearCards().catch((error: unknown) => reportMobileFault('push_clear_failed', error))
}

const dataRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null

const callIdFromCancellation = (value: unknown): string | null => {
  const data = dataRecord(value)
  return data?.version === CALL_PUSH_PROTOCOL_VERSION
    && data.kind === 'call.cancel'
    && typeof data.callId === 'string'
    ? data.callId
    : null
}

const isRingForCall = (value: unknown, callId: string): boolean => {
  const data = dataRecord(value)
  return data?.version === CALL_PUSH_PROTOCOL_VERSION
    && data.kind === 'call.ring'
    && data.callId === callId
}

/** Remove only the matching incoming-call card; message notifications remain. */
const dismissNativeCallNotification = async (callId: string): Promise<void> => {
  const presented = await Notifications.getPresentedNotificationsAsync()
  await Promise.all(
    presented
      .filter((notification) => isRingForCall(notification.request.content.data, callId))
      .map((notification) => Notifications.dismissNotificationAsync(notification.request.identifier)),
  )
}

/** A cancellation push removes its matching ring while the native shell is alive. */
export const subscribeToCallPushCancellation = (): (() => void) => {
  const subscription = Notifications.addNotificationReceivedListener((notification) => {
    const callId = callIdFromCancellation(notification.request.content.data)
    if (!callId) return
    void dismissNativeCallNotification(callId).catch((error) => reportMobileFault('push_clear_failed', error))
  })
  return () => subscription.remove()
}

const consumePushResponse = createPushTapConsumer((key) => {
  try {
    // A delayed listener must not clear a newer response it never claimed.
    if (pushResponseKey(Notifications.getLastNotificationResponse()) === key) {
      Notifications.clearLastNotificationResponse()
    }
  } catch (error) {
    reportMobileFault('push_clear_failed', error)
  }
})

/** Claim the notification that launched the process. */
export const takeInitialPushNavigationPath = (): string | null =>
  consumePushResponse(Notifications.getLastNotificationResponse())

/**
 * Delivers foreground notification taps to the shell as internal paths.
 * Cold starts use takeInitialPushNavigationPath.
 */
export const subscribeToPushNavigation = (
  navigate: (path: string) => void,
): (() => void) => {
  const handleResponse = (response: Notifications.NotificationResponse): void => {
    const path = consumePushResponse(response)
    if (path) navigate(path)
  }

  const subscription = Notifications.addNotificationResponseReceivedListener(handleResponse)

  return () => {
    subscription.remove()
  }
}
