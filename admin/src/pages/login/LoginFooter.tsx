import { useState, type MouseEvent } from 'react'
import { faGlobe } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useTranslation } from 'react-i18next'
import { AppDownloads, NESSIE_DOCS_URL, type AppDownloadsCopy } from '@nessie/sign-in-surface'

import { Dialog } from '../../components/shared/Dialog'
import { LANGUAGES, type Language } from '../../i18n/languages'
import { isDesktopApp } from '../../lib/desktop'
import { openExternalUrl } from '../../lib/open-external-url'
import { useLocalization } from '../../providers/LocalizationProvider'

/**
 * The sign-in page's footer links: the apps and the documentation, and nothing
 * else. Download opens the platform choices in a dialog so they never sit
 * beside the sign-in action; a desktop shell, which already is the app, shows
 * the documentation only and opens it in the system browser.
 */
export const LoginFooterLinks = ({ showDownloads }: { showDownloads: boolean }) => {
  const { t } = useTranslation('auth')
  const [downloadsOpen, setDownloadsOpen] = useState(false)

  const downloadCopy: AppDownloadsCopy = {
    more: t('downloads.more'),
    androidDetail: t('downloads.androidDetail'),
    comingSoon: t('downloads.comingSoon'),
    iphoneAndIpad: t('downloads.iphoneAndIpad'),
    appleSilicon: t('downloads.appleSilicon'),
    intel: t('downloads.intel'),
    windowsDetail: t('downloads.windowsDetail'),
    macM1AndLater: t('downloads.macM1AndLater'),
    intelProcessors: t('downloads.intelProcessors'),
    executorLabel: t('downloads.executorLabel'),
    executorNote: t('downloads.executorNote'),
    releases: t('downloads.releases'),
  }

  const openDocumentation = (event: MouseEvent<HTMLAnchorElement>): void => {
    if (!isDesktopApp()) return
    event.preventDefault()
    void openExternalUrl(NESSIE_DOCS_URL)
  }

  return (
    <>
      {showDownloads ? (
        <button className="signin-footer-link" onClick={() => setDownloadsOpen(true)} type="button">
          {t('footer.download')}
        </button>
      ) : null}
      <a
        className="signin-footer-link"
        href={NESSIE_DOCS_URL}
        onClick={openDocumentation}
        rel="noreferrer"
        target="_blank"
      >
        {t('footer.documentation')}
      </a>
      {showDownloads ? (
        <Dialog onClose={() => setDownloadsOpen(false)} open={downloadsOpen} title={t('downloads.heading')}>
          <AppDownloads copy={downloadCopy} />
        </Dialog>
      ) : null}
    </>
  )
}

/** The language of this screen and of the provider's that follows it. */
export const LoginLanguageControl = () => {
  const { t } = useTranslation('auth')
  const { language, setLanguage } = useLocalization()
  return (
    <label className="signin-language">
      <FontAwesomeIcon aria-hidden="true" icon={faGlobe} />
      <select
        aria-label={t('login.language')}
        className="signin-language-select"
        onChange={(event) => setLanguage(event.target.value as Language)}
        value={language}
      >
        {LANGUAGES.map((option) => (
          <option key={option.code} value={option.code}>
            {option.nativeName}
          </option>
        ))}
      </select>
    </label>
  )
}
