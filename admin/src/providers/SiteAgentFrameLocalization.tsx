import { createInstance } from 'i18next'
import { useEffect, useState, type ReactNode } from 'react'
import { I18nextProvider } from 'react-i18next'
import { catalogBackend, localizationOptions } from '../i18n/i18n'
import { DEFAULT_LANGUAGE, languageFromInterface } from '../i18n/languages'

/** Host presentation must not race the frame account's saved language preference. */
export const SiteAgentFrameLocalization = ({ language, children, pending }: {
  language: string | null; children: ReactNode; pending: ReactNode
}) => {
  const [locale] = useState(() => languageFromInterface([language ?? '']) ?? DEFAULT_LANGUAGE)
  const [instance] = useState(createInstance)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let mounted = true
    void instance.use(catalogBackend).init(localizationOptions(locale)).then(() => { if (mounted) setReady(true) })
    return () => { mounted = false }
  }, [instance, locale])
  return ready ? <I18nextProvider i18n={instance}>{children}</I18nextProvider>
    : pending
}
