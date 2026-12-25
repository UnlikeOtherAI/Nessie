import type { EarlierPage } from '../../src/core/navigation/earlier-page'
import { requireOptionalNativeModule, type EventSubscription } from 'expo-modules-core'

type NativeKelpie = EarlierPage & {
  prepare: () => Promise<{ protocolVersion: 1; nonce: string; localBrowser?: true } | null>
  receive: (message: string) => Promise<void>
  retire: () => Promise<void>
  addListener: (event: 'onHostRequest', listener: (event: { message: string }) => void) => EventSubscription
}

/** Absent in older shells and Expo Go; those builds never advertise the browser. */
export const nativeKelpie = requireOptionalNativeModule<NativeKelpie>('NessieKelpie')
