import { faBars, faChevronDown, faMagnifyingGlass, faXmark } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useCopy, useNamespaces } from '../i18n/catalog'
import { LanguagePicker } from '../i18n/LanguagePicker'
import { LocalLink } from '../i18n/paths'
import { Rich } from '../i18n/rich'
import { pagesInGroup } from '../pages/registry'
import { useLandingTeams } from '../signed-in-teams/use-landing-teams'
import { accountUrl, navItems, signInUrl } from './content'
import { DocsMenuPanel, useInsideWindow } from './docs-menu'
import { readConsent, writeConsent, type Consent } from './cookie-consent'
import { Button, openCookieEvent } from './ui'
import { HangingWave } from './wave'

type MenuEntry = { href: string; label: string; summary: string }

/**
 * A top-level item that really does open something.
 *
 * The chevron used to be painted on three items that had no menu behind them
 * and simply scrolled the page — a control that says "there is more here" and
 * then does nothing when you press it. Now the chevron exists only where this
 * component does, and the panel it promises opens on click, on hover, and on
 * keyboard focus, and closes on Escape or a click outside.
 */
const NavMenu = ({ children, label, wide = false }: {
  /** The panel's contents; `close` shuts the panel once a link in it is followed. */
  children: (close: () => void) => ReactNode
  label: string
  /** A panel wider than its trigger's neighbourhood, nudged back inside the window. */
  wide?: boolean
}) => {
  const [open, setOpen] = useState(false)
  const holder = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const shift = useInsideWindow(panel, open && wide)

  useEffect(() => {
    if (!open) return undefined
    const away = (event: MouseEvent) => {
      if (!holder.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  const panelClasses = ['n-nav-panel']
  if (open) panelClasses.push('n-nav-panel-open')
  if (wide) panelClasses.push('n-nav-panel-wide')
  return (
    <div
      className="n-nav-menu"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      ref={holder}
    >
      <button
        aria-expanded={open}
        aria-haspopup="true"
        className="n-nav-menu-trigger"
        onClick={() => setOpen(!open)}
        type="button"
      >
        {label}
        <FontAwesomeIcon className={open ? 'n-nav-chevron n-nav-chevron-up' : 'n-nav-chevron'} icon={faChevronDown} />
      </button>
      <div className={panelClasses.join(' ')} ref={panel} style={shift ? { translate: `${shift}px 0` } : undefined}>
        {children(() => setOpen(false))}
      </div>
    </div>
  )
}

const MenuEntries = ({ close, entries, onNavigate }: {
  close: () => void
  entries: MenuEntry[]
  onNavigate: () => void
}) => (
  <>
    {entries.map((entry) => (
      <LocalLink
        className="n-nav-panel-item"
        key={entry.href}
        onClick={() => { close(); onNavigate() }}
        to={entry.href}
      >
        <strong>{entry.label}</strong>
        <span>{entry.summary}</span>
      </LocalLink>
    ))}
  </>
)

/**
 * A menu is either a group of pages from the registry or a hand-written list
 * of places on the homepage. Both render the same; only where they come from
 * differs, because a homepage section is not a page and never will be.
 */
const useNavigation = () => {
  const get = useNamespaces(['common'])
  const nav = get('common').nav
  const fromRegistry = (group: 'solutions' | 'why'): MenuEntry[] =>
    pagesInGroup(group).map((page) => {
      const copy = page.copy(get)
      return { href: page.path, label: copy.navLabel, summary: copy.summary }
    })
  return navItems.map((item) => {
    if (item.menu === 'team' || item.menu === 'solutions') {
      const group: { label: string; items: Record<string, { label: string; summary: string }> } = nav[item.menu]
      const entries = item.items.map((entry) => ({ href: entry.href, ...group.items[entry.key]! }))
      return { docs: false, entries, href: item.href, key: item.key, label: group.label }
    }
    // The docs are a tree of categories, not a list of pages (`docs-menu.tsx`).
    if (item.menu === 'resources') return { docs: true, entries: null, href: item.href, key: item.key, label: nav[item.key] }
    const entries = item.menu === 'none' ? null : fromRegistry(item.menu)
    return { docs: false, entries, href: item.href, key: item.key, label: nav[item.key] }
  })
}

export function Header() {
  const [open, setOpen] = useState(false)
  const { settled, signedIn } = useLandingTeams()
  const copy = useCopy('common')
  const navigation = useNavigation()
  return (
    <header className="n-header">
      <div className="n-header-inner">
        <LocalLink className="n-brand" to="/">
          <img alt="" src="/nessie-mark.svg" />
          nessie
        </LocalLink>
        <nav aria-label={copy.nav.label} className={open ? 'n-nav n-nav-open' : 'n-nav'}>
          {navigation.map((item) => {
            const done = () => setOpen(false)
            if (item.docs) {
              return (
                <NavMenu key={item.key} label={item.label} wide>
                  {(close) => <DocsMenuPanel onNavigate={() => { close(); done() }} />}
                </NavMenu>
              )
            }
            const { entries } = item
            return entries
              ? (
                <NavMenu key={item.key} label={item.label}>
                  {(close) => <MenuEntries close={close} entries={entries} onNavigate={done} />}
                </NavMenu>
              )
              : (
                <LocalLink key={item.key} onClick={done} to={item.href}>
                  {item.label}
                </LocalLink>
              )
          })}
        </nav>
        <div className="n-header-actions">
          <LanguagePicker />
          <button aria-label={copy.header.search} className="n-icon-btn" type="button">
            <FontAwesomeIcon icon={faMagnifyingGlass} />
          </button>
          {/* One door, and which door depends on who is at it. A page that has
              just listed your teams by name has no business offering you a
              "Sign in" button; it should offer you your account. Nothing is
              drawn until the read settles, because the anonymous visitor is
              almost all of this page's traffic and must not see it change its
              mind. */}
          {settled
            ? (signedIn
              // Primary, because for somebody already signed in this is the
              // thing they came back for — the quiet link is for the visitor
              // who has to sign in before anything else can happen.
              ? <Button href={accountUrl}>{copy.header.account}</Button>
              : <a className="n-signin" href={signInUrl}>{copy.header.signIn}</a>)
            : null}
          <button aria-label={copy.header.menu} className="n-icon-btn n-menu" onClick={() => setOpen(!open)} type="button">
            <FontAwesomeIcon icon={open ? faXmark : faBars} />
          </button>
        </div>
      </div>
      <HangingWave color="var(--n-ink)" />
    </header>
  )
}

/** True once the page is running in a browser, after the server-rendered markup has been adopted. */
const useMounted = () => {
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  return mounted
}

/**
 * Drawn only in the browser: the prerendered page cannot know whether this
 * visitor has already answered, and a bar that flashed up for people who had
 * would be worse than one that appears a moment after the page does.
 */
export function CookieBar() {
  return useMounted() ? <CookieBarBody /> : null
}

function CookieBarBody() {
  const copy = useCopy('common').cookie
  const [open, setOpen] = useState(() => readConsent() === null)
  const [prefs, setPrefs] = useState(false)
  const [analytics, setAnalytics] = useState(() => readConsent()?.analytics ?? false)

  useEffect(() => {
    const reopen = () => {
      setOpen(true)
      setPrefs(true)
    }
    window.addEventListener(openCookieEvent, reopen)
    return () => window.removeEventListener(openCookieEvent, reopen)
  }, [])

  if (!open) return null

  const save = (consent: Consent) => {
    writeConsent(consent)
    setAnalytics(consent.analytics)
    setOpen(false)
    setPrefs(false)
  }

  return (
    <div aria-label={copy.label} className="n-cookie" role="dialog">
      <div className="n-cookie-body">
        <p>
          {copy.text} <LocalLink to="/privacy">{copy.policy}</LocalLink>
        </p>
        {prefs && (
          <div className="n-cookie-prefs">
            <label>
              <input checked disabled type="checkbox" />
              <span><Rich text={copy.essential} /></span>
            </label>
            <label>
              <input checked={analytics} onChange={(e) => setAnalytics(e.target.checked)} type="checkbox" />
              <span><Rich text={copy.analytics} /></span>
            </label>
          </div>
        )}
      </div>
      <div className="n-cookie-actions">
        {prefs ? (
          <button className="n-btn n-btn-ghost" onClick={() => save({ analytics })} type="button">
            {copy.save}
          </button>
        ) : (
          <button className="n-btn n-btn-ghost" onClick={() => setPrefs(true)} type="button">
            {copy.preferences}
          </button>
        )}
        <button className="n-btn n-btn-ghost" onClick={() => save({ analytics: false })} type="button">
          {copy.reject}
        </button>
        <button className="n-btn" onClick={() => save({ analytics: true })} type="button">
          {copy.accept}
        </button>
      </div>
    </div>
  )
}
