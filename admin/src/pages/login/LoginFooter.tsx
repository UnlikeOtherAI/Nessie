import type { MouseEvent } from 'react'
import { faGlobe } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useTranslation } from 'react-i18next'
import { NESSIE_DOCS_URL, NESSIE_DOWNLOAD_URL } from '@nessie/sign-in-surface'

import { LANGUAGES, type Language } from '../../i18n/languages'
import { isDesktopApp } from '../../lib/desktop'
import { openExternalUrl } from '../../lib/open-external-url'
import { useLocalization } from '../../providers/LocalizationProvider'

/**
 * The sign-in page's footer links: the website's download page and the
 * documentation, and nothing else. A desktop shell, which already is the app,
 * shows the documentation only and opens it in the system browser.
 */
export const LoginFooterLinks = ({ showDownloads }: { showDownloads: boolean }) => {
  const { t } = useTranslation('auth')

  const openDocumentation = (event: MouseEvent<HTMLAnchorElement>): void => {
    if (!isDesktopApp()) return
    event.preventDefault()
    void openExternalUrl(NESSIE_DOCS_URL)
  }

  return (
    <>
      {showDownloads ? (
        <a className="signin-footer-link" href={NESSIE_DOWNLOAD_URL} rel="noreferrer" target="_blank">
          {t('footer.download')}
        </a>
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
    </>
  )
}

/** The language of this screen and of the provider's that follows it. */
export const LoginLanguageControl = ({ languages = LANGUAGES }: {
  /** The languages this doorway offers; every admin language unless told otherwise. */
  languages?: readonly (typeof LANGUAGES)[number][]
}) => {
  const { t } = useTranslation('auth')
  const { language, setLanguage } = useLocalization()
  // A doorway that offers fewer languages than the one in use (the family
  // address, read in German): the screen falls back to its first language,
  // and so does the control.
  const offered = languages.some((option) => option.code === language) ? language : languages[0]?.code
  return (
    <label className="signin-language">
      <FontAwesomeIcon aria-hidden="true" icon={faGlobe} />
      <select
        aria-label={t('login.language')}
        className="signin-language-select"
        onChange={(event) => setLanguage(event.target.value as Language)}
        value={offered}
      >
        {languages.map((option) => (
          <option key={option.code} value={option.code}>
            {option.nativeName}
          </option>
        ))}
      </select>
    </label>
  )
}
