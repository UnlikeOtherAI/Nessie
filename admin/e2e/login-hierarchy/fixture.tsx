import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faArrowRight, faGlobe } from '@fortawesome/free-solid-svg-icons'
import {
  AppDownloads, NESSIE_DOCS_URL, SignedInTeamsList, SignInSurface, type LandingTeam,
} from '@nessie/sign-in-surface'
import '@nessie/sign-in-surface/styles.css'
import en from '../../src/i18n/locales/en-GB/auth.json'
import cs from '../../src/i18n/locales/cs/auth.json'

// The sign-in surface over demo data, one state per `?state=`:
// plain (default), teams, notice, adding, downloads.
const state = new URLSearchParams(window.location.search).get('state') ?? 'plain'

const entry = (team: string) =>
  `https://nessie.works/login?return=https%3A%2F%2Facme.nessie.works%2F${team}%2Fchannels#nessie-entry=${team}`
const teams: LandingTeam[] = [
  { active: true, entryHref: entry('design'), href: 'https://acme.nessie.works/design/channels',
    label: 'Design', orgName: 'Acme' },
  { active: false, entryHref: entry('sales'), href: 'https://acme.nessie.works/sales/channels',
    label: 'Sales Team', orgName: 'Acme' },
  { active: false, entryHref: null, href: null, label: 'Finance', orgName: 'Globex Holdings' },
]

function Fixture() {
  const [language, setLanguage] = useState('en')
  const copy = language === 'cs' ? cs : en
  if (state === 'downloads') {
    // The dialog that holds these is the admin's; the page class stands in for its theme.
    return <div className="signin-page"><div style={{ margin: '0 auto', maxWidth: 440, padding: 24 }}>
      <AppDownloads copy={copy.downloads} /></div></div>
  }
  const adding = state === 'adding'
  return <SignInSurface productName="Nessie" signInLabel={copy.surface.signInRegion}
    logo={<img alt="" className="signin-wordmark-mark" src="/icon-1024.png" />}
    title={adding ? copy.accounts.addTitle : copy.surface.title}
    lede={adding ? copy.accounts.addLede.replace('{{email}}', 'ada@example.com') : undefined}
    aside={state === 'teams' ? <div className="signin-aside-inner">
      <h2 className="signin-aside-title">{copy.teams.title}</h2>
      <SignedInTeamsList copy={copy.teams} teams={teams} />
    </div> : undefined}
    footerLabel={copy.footer.label}
    footerLinks={<>
      <button className="signin-footer-link" type="button">{copy.footer.download}</button>
      <a className="signin-footer-link" href={NESSIE_DOCS_URL}>{copy.footer.documentation}</a>
    </>}
    languageControl={<label className="signin-language"><FontAwesomeIcon icon={faGlobe} />
      <select className="signin-language-select" aria-label={copy.login.language} value={language}
        onChange={(event) => setLanguage(event.target.value)}>
        <option value="en">English (UK)</option><option value="cs">Čeština</option>
      </select></label>}>
    {state === 'notice' ? <p className="signin-notice" role="status">{copy.login.accessUnverified}</p> : null}
    <button className="signin-cta signin-cta-primary" type="button">
      {adding ? 'UnlikeOtherAI' : copy.login.getIn}<FontAwesomeIcon icon={faArrowRight} />
    </button>
    {adding ? <p className="signin-note">
      <a className="signin-link" href="#back">{copy.accounts.backToCurrent.replace('{{email}}', 'ada@example.com')}</a>
    </p> : null}
  </SignInSurface>
}

createRoot(document.getElementById('root')!).render(<Fixture />)
