import { parseNativeHostedLink } from '@nessie/schemas/native-hosted-link'
import { requireNativeViewManager } from 'expo-modules-core'
import { useEffect, useRef, useState } from 'react'
import { Linking, StyleSheet, View, type ViewProps } from 'react-native'

import { ADMIN_URL, APP_VARIANT } from './src/app-variant'
import { NativeLaunchSplash } from './src/components/NativeLaunchSplash'
import { nativeChatApiOrigin } from './src/lib/native-chat-origin'
import {
  getNativePushRegistration,
  subscribeToPushNavigation,
  subscribeToPushTokenChanges,
  takeInitialPushNavigationPath,
  type NativePushRegistration,
} from './src/lib/push-notifications'

type FamilyLink = { path: string; serial: string }

type NativeFamilyProps = ViewProps & {
  /** The API this installation signs in to. */
  endpoint: string
  /** This installation's push address; the native app registers it for whoever is signed in. */
  device?: Record<string, string>
  /** A family address the system opened the app with: a link or an alert. */
  link?: FamilyLink
  onSession?: (event: { nativeEvent: { signedIn: boolean } }) => void
}

const NativeFamily = requireNativeViewManager<NativeFamilyProps>('NessieFamily')

const ENDPOINT = nativeChatApiOrigin(ADMIN_URL, process.env.EXPO_PUBLIC_CHAT_API_ORIGIN) ?? 'https://api.nessie.works'

const deviceFields = (registration: NativePushRegistration | null): Record<string, string> | undefined => {
  if (!registration) return undefined
  return {
    token: registration.token,
    ...(registration.appVersion ? { appVersion: registration.appVersion } : {}),
    ...(registration.apnsEnvironment ? { apnsEnvironment: registration.apnsEnvironment } : {}),
  }
}

/**
 * Nessie Family. The whole app is one native view (`NessieFamilyModule`): the
 * sign-in screen, then the family's own screens. This component never mounts a
 * web view; it only passes on what React Native's side of the app receives
 * from the system. Signing in opens the system sign-in sheet from native code.
 */
const FamilyApp = () => {
  const [device, setDevice] = useState<Record<string, string> | undefined>(undefined)
  const [link, setLink] = useState<FamilyLink | undefined>(undefined)
  const [signedIn, setSignedIn] = useState(false)
  const serial = useRef(0)

  useEffect(() => {
    const open = (path: string | null | undefined): void => {
      if (!path) return
      serial.current += 1
      setLink({ path, serial: String(serial.current) })
    }
    const receive = (url: string | null): void => {
      if (url) open(parseNativeHostedLink(url, 'family')?.path)
    }
    open(takeInitialPushNavigationPath())
    void Linking.getInitialURL().then(receive).catch(() => undefined)
    const links = Linking.addEventListener('url', ({ url }) => receive(url))
    const pushes = subscribeToPushNavigation(open)
    return () => {
      links.remove()
      pushes()
    }
  }, [])

  // Alerts are asked for once somebody is signed in: nobody is asked on the sign-in screen.
  useEffect(() => {
    if (!signedIn) return undefined
    let live = true
    void getNativePushRegistration()
      .then((registration) => { if (live) setDevice(deviceFields(registration)) })
      .catch(() => undefined)
    const tokens = subscribeToPushTokenChanges((registration) => setDevice(deviceFields(registration)))
    return () => {
      live = false
      tokens()
    }
  }, [signedIn])

  return (
    <View style={[styles.fill, { backgroundColor: APP_VARIANT.chrome?.paper }]}>
      <NativeFamily
        device={device}
        endpoint={ENDPOINT}
        link={link}
        onSession={(event) => setSignedIn(event.nativeEvent.signedIn)}
        style={styles.fill}
      />
      <NativeLaunchSplash pending={false} />
    </View>
  )
}

const styles = StyleSheet.create({ fill: { flex: 1 } })

export default FamilyApp
