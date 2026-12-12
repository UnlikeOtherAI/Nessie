import { useTranslation } from 'react-i18next'

export type BrowserNames = {
  /** "Ada’s browser", or "Your browser" for the person's own. */
  title: string
  /** The picture's action: open the Browser column on it. */
  open: string
  /** The minimised pill's action: bring the miniature back. */
  restore: string
}

/**
 * What a live browser is called on every face that shows it. A person's own
 * browser, from their conversation with themselves, has no agent and is
 * "Your browser" — never a name built from the word "You".
 */
export const useBrowserNames = (agentName: string | null): BrowserNames => {
  const { t } = useTranslation('browserCloud')
  return agentName === null
    ? { open: t('pip.openOwn'), restore: t('pip.restoreOwn'), title: t('direct.yourBrowser') }
    : {
        open: t('pip.open', { agent: agentName }),
        restore: t('pip.restore', { agent: agentName }),
        title: t('pip.region', { agent: agentName }),
      }
}
