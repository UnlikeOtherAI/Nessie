import { createContext, useContext } from 'react'

import { APP_DISPLAY_NAME } from '../app-variant'
import { nativeAppCopy } from '../lib/native-app-copy'
import type { NativeLocale } from './native-locale'

import enGB from './locales/en-GB/native.json'
import enUS from './locales/en-US/native.json'
import cs from './locales/cs/native.json'
import de from './locales/de/native.json'
import fr from './locales/fr/native.json'
import it from './locales/it/native.json'
import es from './locales/es/native.json'

export type NativeCopy = typeof enGB
export type { NativeLocale } from './native-locale'

const catalogues: Record<NativeLocale, NativeCopy> = {
  'en-GB': enGB,
  'en-US': enUS,
  cs,
  de,
  fr,
  it,
  es,
}

export const nativeCopyFor = (locale: NativeLocale): NativeCopy => nativeAppCopy(catalogues[locale], APP_DISPLAY_NAME)

const NativeCopyContext = createContext<NativeCopy>(nativeCopyFor('en-GB'))
export const NativeCopyProvider = NativeCopyContext.Provider
export const useNativeCopy = (): NativeCopy => useContext(NativeCopyContext)
