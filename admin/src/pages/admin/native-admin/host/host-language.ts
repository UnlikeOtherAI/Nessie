import { useEffect, useState } from 'react'
import { initReactI18next } from 'react-i18next'
import i18n, { catalogBackend, localizationOptions } from '../../../../i18n/i18n'
import { DEFAULT_LANGUAGE, isLanguage, type Language } from '../../../../i18n/languages'

let started: Promise<unknown> | null = null

const show = async (language: Language): Promise<void> => {
  // The web entry point detects a language. The app already knows it.
  started ??= i18n.use(catalogBackend).use(initReactI18next).init(localizationOptions(language))
  await started
  if (i18n.language !== language) await i18n.changeLanguage(language)
}

/** False until the words are loaded, so no screen publishes a translation key. */
export function useHostLanguage(wanted: string, fault: (error: unknown) => void): boolean {
  const language = isLanguage(wanted) ? wanted : DEFAULT_LANGUAGE
  const [ready, setReady] = useState(i18n.isInitialized)
  useEffect(() => {
    let current = true
    show(language).then(() => { if (current) setReady(true) }, (error: unknown) => {
      started = null
      if (current) fault(error)
    })
    return () => { current = false }
  }, [fault, language])
  return ready
}
