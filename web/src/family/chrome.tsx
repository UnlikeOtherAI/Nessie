// The family site's header and footer. A family arrives to be shown one
// thing and to start, so the header carries four section links, Help and one
// button, not the work site's menus.

import { faBars, faXmark } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useState, type ReactNode } from 'react'

import { CookieBar } from '../home/header'
import { openCookieEvent } from '../home/ui'
import { useCopy } from '../i18n/catalog'
import { LanguagePicker } from '../i18n/LanguagePicker'
import { LocalLink } from '../i18n/paths'
import { familySignInUrl, helpPath, privacyUrl, startPath, termsUrl, workSiteUrl } from './content'

const sections = [
  { href: '#helpers', key: 'helpers' },
  { href: '#parents', key: 'parents' },
  { href: '#how', key: 'how' },
  { href: '#price', key: 'price' },
] as const

export function FamilyHeader() {
  const copy = useCopy('family').header
  const [open, setOpen] = useState(false)
  return (
    <header className="f-header">
      <div className="f-header-inner">
        <LocalLink aria-label={copy.brand} className="f-brand" to="/">
          <img alt="" height={48} loading="eager" src="/media/family/logo/lockup-light-288.webp" width={144} />
        </LocalLink>
        <nav aria-label={copy.navLabel} className={open ? 'f-nav f-nav-open' : 'f-nav'}>
          {sections.map((section) => (
            <LocalLink key={section.key} onClick={() => setOpen(false)} to={section.href}>
              {copy[section.key]}
            </LocalLink>
          ))}
          <LocalLink onClick={() => setOpen(false)} to={helpPath}>{copy.help}</LocalLink>
          <a className="f-nav-signin" href={familySignInUrl}>{copy.signIn}</a>
        </nav>
        <div className="f-header-actions">
          <LanguagePicker />
          <a className="f-signin" href={familySignInUrl}>{copy.signIn}</a>
          <LocalLink className="f-btn f-btn-small" to={startPath}>{copy.cta}</LocalLink>
          <button aria-label={copy.menu} className="f-menu" onClick={() => setOpen(!open)} type="button">
            <FontAwesomeIcon icon={open ? faXmark : faBars} />
          </button>
        </div>
      </div>
    </header>
  )
}

export function FamilyFooter() {
  const copy = useCopy('family').footer
  return (
    <footer className="f-footer">
      <div className="f-container f-footer-inner">
        <div className="f-footer-brand">
          <LocalLink to="/">
            <img alt="Nessie Family" height={48} loading="lazy" src="/media/family/logo/lockup-dark-288.webp" width={144} />
          </LocalLink>
          <p>{copy.maker}</p>
        </div>
        <nav>
          <LocalLink to={helpPath}>{copy.help}</LocalLink>
          <a href={workSiteUrl}>{copy.work}</a>
          <a href={privacyUrl}>{copy.privacy}</a>
          <a href={termsUrl}>{copy.terms}</a>
          <button onClick={() => window.dispatchEvent(new Event(openCookieEvent))} type="button">
            {copy.cookies}
          </button>
        </nav>
      </div>
    </footer>
  )
}

/** Every family page: the site's colours, its header and footer, and the cookie bar. */
export function FamilyShell({ children }: { children: ReactNode }) {
  return (
    <div className="f-site">
      <FamilyHeader />
      {children}
      <FamilyFooter />
      <CookieBar policyHref={privacyUrl} />
    </div>
  )
}
