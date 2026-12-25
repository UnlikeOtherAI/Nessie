import Constants from 'expo-constants'

import { nativeAuthCallbackUrl, parseVariantIdentity, resolveAdminUrl } from './lib/variant-identity'

export const APP_DISPLAY_NAME = Constants.expoConfig?.name ?? 'Nessie'

export const APP_VARIANT = parseVariantIdentity(Constants.expoConfig?.extra?.nessieVariant)

// The server this app talks to, by the address of its web app. Dev builds use
// the dev server on the Mac's LAN address, release builds the variant's own.
// EXPO_PUBLIC_ADMIN_URL overrides both (e.g. a standalone Release build that
// still targets the LAN dev admin). Keep the Nessie address in sync with the
// desktop tauri.conf.json dev/prod URLs.
export const ADMIN_URL = resolveAdminUrl(APP_VARIANT, {
  override: process.env.EXPO_PUBLIC_ADMIN_URL,
  dev: __DEV__,
})

/** This app's own sign-in return, `nessie://auth/callback` or `nessie-family://auth/callback`. */
export const AUTH_CALLBACK_URL = nativeAuthCallbackUrl(APP_VARIANT)
