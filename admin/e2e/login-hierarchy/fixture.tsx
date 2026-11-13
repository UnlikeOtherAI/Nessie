import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faArrowRight, faGlobe } from '@fortawesome/free-solid-svg-icons'
import {
  NESSIE_DOCS_URL, NESSIE_DOWNLOAD_URL, SignedInTeamsList, SignInSurface, type LandingTeam,
} from '@nessie/sign-in-surface'
import { SignInHeadline } from '../../src/components/primitives/SignInHeadline'
import '@nessie/sign-in-surface/styles.css'
import en from '../../src/i18n/locales/en-GB/auth.json'
import enUS from '../../src/i18n/locales/en-US/auth.json'
import cs from '../../src/i18n/locales/cs/auth.json'
import de from '../../src/i18n/locales/de/auth.json'
import fr from '../../src/i18n/locales/fr/auth.json'
import it from '../../src/i18n/locales/it/auth.json'
import es from '../../src/i18n/locales/es/auth.json'

// Real shared headline, over demo controls; state and language are fixture-only.
const query = new URLSearchParams(window.location.search)
const state = query.get('state') ?? 'plain'
const catalogs = { 'en-GB': en, 'en-US': enUS, cs, de, fr, it, es }
type Locale = keyof typeof catalogs
const requested = query.get('language') ?? 'en-GB'
const initial = (requested in catalogs ? requested : 'en-GB') as Locale
const i18n = createInstance()
const entry = (team: string) =>
  'https://nessie.works/login?return=https%3A%2F%2Facme.nessie.works%2F' + team + '%2Fchannels#nessie-entry=' + team
const teams: LandingTeam[] = [
  { active: true, entryHref: entry('design'), href: 'https://acme.nessie.works/design/channels',
    label: 'Design', orgName: 'Acme' },
  { active: false, entryHref: entry('sales'), href: 'https://acme.nessie.works/sales/channels',
    label: 'Sales Team', orgName: 'Acme' },
  { active: false, entryHref: null, href: null, label: 'Finance', orgName: 'Globex Holdings' },
]

function Fixture() {
  const [language, setLanguage] = useState<Locale>(initial)
  const copy = catalogs[language]
  const adding = state === 'adding'
  return <I18nextProvider i18n={i18n}><SignInSurface productName="Nessie" signInLabel={copy.surface.signInRegion}
    logo={<img alt="" className="signin-wordmark-mark" src="/icon-1024.png" />}
    title={adding ? copy.accounts.addTitle : <SignInHeadline />}
    lede={adding ? copy.accounts.addLede.replace('{{email}}', 'ada@example.com') : undefined}
    aside={state === 'teams' ? <div className="signin-aside-inner">
      <h2 className="signin-aside-title">{copy.teams.title}</h2>
      <SignedInTeamsList copy={copy.teams} teams={teams} />
    </div> : undefined}
    footerLabel={copy.footer.label}
    footerLinks={<>
      <a className="signin-footer-link" href={NESSIE_DOWNLOAD_URL}>{copy.footer.download}</a>
      <a className="signin-footer-link" href={NESSIE_DOCS_URL}>{copy.footer.documentation}</a>
    </>}
    languageControl={<label className="signin-language"><FontAwesomeIcon icon={faGlobe} />
      <select className="signin-language-select" aria-label={copy.login.language} value={language}
        onChange={(event) => {
          const next = event.target.value as Locale
          setLanguage(next)
          void i18n.changeLanguage(next)
        }}>
        {Object.keys(catalogs).map(locale => <option key={locale} value={locale}>{locale}</option>)}
      </select></label>}>
    {state === 'notice' ? <p className="signin-notice" role="status">{copy.login.accessUnverified}</p> : null}
    <button className="signin-cta signin-cta-primary" type="button">
      {adding ? 'UnlikeOtherAI' : copy.login.getIn}<FontAwesomeIcon icon={faArrowRight} />
    </button>
    {adding ? <p className="signin-note">
      <a className="signin-link" href="#back">{copy.accounts.backToCurrent.replace('{{email}}', 'ada@example.com')}</a>
    </p> : null}
  </SignInSurface></I18nextProvider>
}

void i18n.init({
  lng: initial, fallbackLng: false, defaultNS: 'auth', interpolation: { escapeValue: false },
  resources: Object.fromEntries(Object.entries(catalogs).map(([locale, auth]) => [locale, { auth }])),
}).then(() => { createRoot(document.getElementById('root')!).render(<Fixture />) })
