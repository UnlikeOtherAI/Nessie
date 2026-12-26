import { createContext, useContext } from 'react'

import { APP_DISPLAY_NAME } from '../app-variant'
import { nativeAppCopy } from '../lib/native-app-copy'
import type { NativeLocale } from './native-locale'
import type enGB from './locales/en-GB/native.json'

export type NativeCopy = typeof enGB
export type { NativeLocale } from './native-locale'

const LOADERS: Record<NativeLocale, () => NativeCopy> = {
  'en-GB': () => require('./locales/en-GB/native.json') as NativeCopy,
  'en-US': () => require('./locales/en-US/native.json') as NativeCopy,
  cs: () => require('./locales/cs/native.json') as NativeCopy,
  de: () => require('./locales/de/native.json') as NativeCopy,
  fr: () => require('./locales/fr/native.json') as NativeCopy,
  it: () => require('./locales/it/native.json') as NativeCopy,
  es: () => require('./locales/es/native.json') as NativeCopy,
}

let cachedLocale: NativeLocale | null = null
let cachedCopy: NativeCopy | null = null

export const nativeCopyFor = (locale: NativeLocale): NativeCopy => {
  if (cachedLocale === locale && cachedCopy !== null) return cachedCopy
  const resolved = nativeAppCopy(LOADERS[locale](), APP_DISPLAY_NAME)
  cachedLocale = locale
  cachedCopy = resolved
  return resolved
}

const NativeCopyContext = createContext<NativeCopy>(nativeCopyFor('en-GB'))
export const NativeCopyProvider = NativeCopyContext.Provider
export const useNativeCopy = (): NativeCopy => useContext(NativeCopyContext)
