import AsyncStorage from '@react-native-async-storage/async-storage'
import { useEffect, useSyncExternalStore } from 'react'
import { reportMobileFault } from '../lib/error-reporting'
import { nativeCopyFor } from './native'
import { AppLanguage, type NativeLocale } from './native-locale'

/** Every version of the app has written it. */
export const LANGUAGE_KEY = 'nessie.native-language'

/** The language of this app. `core/services/language.ts` sets it. */
export const appLanguage = new AppLanguage({
  read: () => AsyncStorage.getItem(LANGUAGE_KEY), write: locale => AsyncStorage.setItem(LANGUAGE_KEY, locale),
}, error => reportMobileFault('js_unhandled', error))

const CHOSEN_KEY = 'nessie.native-language.chosen'

/** A language picked on the sign-in screen. It waits here for the person who signs in. */
export const chosenLanguage = {
  read: () => AsyncStorage.getItem(CHOSEN_KEY),
  write: (locale: NativeLocale | null) => locale === null
    ? AsyncStorage.removeItem(CHOSEN_KEY) : AsyncStorage.setItem(CHOSEN_KEY, locale),
}

export const useNativeLocale = () => {
  const locale = useSyncExternalStore(appLanguage.subscribe, appLanguage.get)
  const ready = useSyncExternalStore(appLanguage.subscribe, appLanguage.isKnown)
  useEffect(() => { void appLanguage.start() }, [])
  return { locale, copy: nativeCopyFor(locale), ready }
}
