import { useEffect } from 'react'
import { Alert, Linking, Platform } from 'react-native'
import * as Application from 'expo-application'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { DIRECT_ANDROID_UPDATE_MANIFEST_URL, RELEASE_CHANNEL } from '../config'
import type { NativeCopy } from '../i18n/native'
import {
  DIRECT_ANDROID_UPDATE_PREFERENCE_KEY, findDirectAndroidUpdate, parseDirectAndroidUpdatePreference,
  remindAboutDirectAndroidUpdateLater, skipDirectAndroidUpdate,
} from './direct-android-updater'

const IS_ANDROID = Platform.OS === 'android'

const checkForDirectAndroidUpdate = async (copy: NativeCopy): Promise<void> => {
  if (!IS_ANDROID || RELEASE_CHANNEL !== 'direct') return
  const currentVersionCode = Number(Application.nativeBuildVersion)
  const storedPreference = await AsyncStorage
    .getItem(DIRECT_ANDROID_UPDATE_PREFERENCE_KEY)
    .catch(() => null)
  const update = await findDirectAndroidUpdate({
    channel: RELEASE_CHANNEL,
    currentVersionCode,
    fetchRelease: fetch,
    manifestUrl: DIRECT_ANDROID_UPDATE_MANIFEST_URL,
    now: Date.now(),
    preference: parseDirectAndroidUpdatePreference(storedPreference),
  })
  if (!update) return

  Alert.alert(
    copy.updates.title,
    copy.updates.ready.replace('{version}', update.version),
    [
      {
        text: copy.updates.skip,
        onPress: () => {
          void AsyncStorage.setItem(
            DIRECT_ANDROID_UPDATE_PREFERENCE_KEY,
            JSON.stringify(skipDirectAndroidUpdate(update.versionCode)),
          )
        },
      },
      {
        text: copy.updates.remindTomorrow,
        onPress: () => {
          void AsyncStorage.setItem(
            DIRECT_ANDROID_UPDATE_PREFERENCE_KEY,
            JSON.stringify(remindAboutDirectAndroidUpdateLater(update.versionCode, Date.now())),
          )
        },
      },
      {
        text: copy.updates.update,
        onPress: () => {
          // Android owns the package-installer confirmation. Opening the
          // signed APK URL is the furthest an ordinary app can safely go.
          void Linking.openURL(update.url).catch(() => undefined)
        },
      },
    ],
  )
}

/** Store builds never enter the direct APK installation flow. */
export const useDirectAndroidUpdate = (copy: NativeCopy, localeReady: boolean): void => {
  useEffect(() => {
    if (localeReady) void checkForDirectAndroidUpdate(copy)
  }, [copy, localeReady])
}
