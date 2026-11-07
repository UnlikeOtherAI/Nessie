import type { SiteAgentFrameTransport } from '@nessie/site-agent-browser'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { languageFromInterface } from '../i18n/languages'

/** Locale is presentation metadata; changing it preserves the frame and conversation. */
export const useSiteAgentFrameLanguage = (transport?: SiteAgentFrameTransport | null) => {
  const { i18n } = useTranslation()
  useEffect(() => {
    const apply = (value: string) => {
      const language = languageFromInterface([value])
      if (language) void i18n.changeLanguage(language)
    }
    apply(transport?.getLanguage() ?? '')
    return transport?.subscribeLanguage(apply)
  }, [i18n, transport])
}
