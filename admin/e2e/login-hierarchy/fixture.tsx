import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faArrowRight, faGlobe } from '@fortawesome/free-solid-svg-icons'
import { AppDownloads, SignInShowcase, SignInSurface } from '@nessie/sign-in-surface'
import '@nessie/sign-in-surface/styles.css'
import '@nessie/sign-in-surface/story.css'
import en from '../../src/i18n/locales/en-GB/auth.json'
import cs from '../../src/i18n/locales/cs/auth.json'

function Fixture() {
  const [language, setLanguage] = useState('en')
  const copy = language === 'cs' ? cs : en
  return <SignInSurface productName="Nessie" badge={copy.surface.badge}
    logo={<img alt="" className="signin-wordmark-mark" src="/icon-1024.png" />}
    languageControl={<label className="signin-language"><FontAwesomeIcon icon={faGlobe} />
      <select className="signin-language-select" aria-label="Language" value={language}
        onChange={(event) => setLanguage(event.target.value)}>
        <option value="en">English (UK)</option><option value="cs">Čeština</option>
      </select></label>}
    title={copy.surface.title} lede={copy.surface.lede}
    after={<AppDownloads copy={copy.downloads} />} showcase={<SignInShowcase />}>
    <button className="signin-cta signin-cta-primary" type="button">
      {copy.login.signInOrSignUp}<FontAwesomeIcon icon={faArrowRight} />
    </button>
  </SignInSurface>
}

createRoot(document.getElementById('root')!).render(<Fixture />)
