import {
  faCheck,
  faDatabase,
  faEnvelope,
  faFolderOpen,
  faHardDrive,
  faHashtag,
  faHandshake,
  faKey,
  faLock,
  faMicrochip,
  faServer,
  faUserPlus,
  faUsers,
  type IconDefinition,
} from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { control, type ControlId } from './content'

// "A bigger team. Full control.": the four promises on the left, one panel on
// the right that replays the active one. The promises advance on their own
// while the section is on screen, until the reader picks one.

const promiseMs = 7000
const tickMs = 850
const ticks = 6

function prefersReducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function Control() {
  const [active, setActive] = useState(0)
  const [tick, setTick] = useState(0)
  const [auto, setAuto] = useState(true)
  const [visible, setVisible] = useState(false)
  const [still, setStill] = useState(false)
  const section = useRef<HTMLElement>(null)

  useEffect(() => {
    if (!prefersReducedMotion()) return
    setStill(true)
    setAuto(false)
    setTick(ticks)
  }, [])

  useEffect(() => {
    const element = section.current
    if (!element) return undefined
    const observer = new IntersectionObserver(([entry]) => setVisible(Boolean(entry?.isIntersecting)), {
      threshold: 0.35,
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  // The panel's own steps: each promise builds up over a few ticks.
  useEffect(() => {
    if (still || !visible || tick >= ticks) return undefined
    const timer = window.setTimeout(() => setTick((t) => t + 1), tickMs)
    return () => window.clearTimeout(timer)
  }, [still, tick, visible])

  useEffect(() => {
    if (!auto || !visible) return undefined
    const timer = window.setTimeout(() => choose((active + 1) % control.items.length, false), promiseMs)
    return () => window.clearTimeout(timer)
  }, [active, auto, visible])

  const choose = (index: number, byReader: boolean) => {
    if (byReader) setAuto(false)
    setActive(index)
    setTick(still ? ticks : 0)
  }

  const item = control.items[active]
  if (!item) return null
  return (
    <section className="n-section n-control" id="control" ref={section}>
      <div className="n-container">
        <p className="n-kicker">{control.kicker}</p>
        <h2 className="n-h2">{control.title}</h2>
        <p className="n-lede">{control.text}</p>
        <div className="n-control-grid">
          <ol className="n-control-list">
            {control.items.map((promise, i) => (
              <li key={promise.id}>
                <button
                  aria-expanded={i === active}
                  className={i === active ? 'n-control-item n-control-item-on' : 'n-control-item'}
                  onClick={() => choose(i, true)}
                  type="button"
                >
                  <span className="n-control-num">{String(i + 1).padStart(2, '0')}</span>
                  <span className="n-control-copy">
                    <span className="n-control-title">{promise.title}</span>
                    <span className="n-control-text"><span>{promise.text}</span></span>
                  </span>
                  {i === active && auto && visible && <span className="n-control-timer" key={active} />}
                </button>
              </li>
            ))}
          </ol>
          <div aria-hidden="true" className="n-control-stage">
            <div className="n-control-panel" key={item.id}>
              <Panel id={item.id} tick={tick} />
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

const on = (shown: boolean, base: string) => (shown ? `${base} n-cp-on` : base)

function Head({ icon, title, sub }: { icon: IconDefinition; title: string; sub: ReactNode }) {
  return (
    <div className="n-cp-head">
      <span className="n-cp-head-icon"><FontAwesomeIcon icon={icon} /></span>
      <span><b>{title}</b><em>{sub}</em></span>
    </div>
  )
}

function Field({ label, value, typed }: { label: string; value: string; typed: boolean }) {
  return (
    <div className={typed ? 'n-cp-field n-cp-field-done' : 'n-cp-field'}>
      <span>{label}</span>
      <b>{typed ? value : <i className="n-cp-caret" />}</b>
    </div>
  )
}

function Panel({ id, tick }: { id: ControlId; tick: number }) {
  switch (id) {
    case 'hire':
      return (
        <>
          <Head icon={faUserPlus} sub="UnlikeOtherAI · Sales team" title="New AI employee" />
          <Field label="Name" typed={tick >= 1} value="Finn" />
          <Field label="Role" typed={tick >= 2} value="Sales agent" />
          <Field label="Responsible person" typed={tick >= 3} value="Alex Morgan" />
          <div className={on(tick >= 4, 'n-cp-note')}>
            <FontAwesomeIcon icon={faEnvelope} /> Its own address: <b>finn@unlikeotherai.com</b>
          </div>
          <div className={on(tick >= 5, 'n-cp-result')}>
            <span className="n-cp-agent"><FontAwesomeIcon icon={faHandshake} /></span>
            Finn joined the Sales team
            <FontAwesomeIcon className="n-cp-ok" icon={faCheck} />
          </div>
        </>
      )
    case 'scope': {
      const grants: [IconDefinition, string, boolean][] = [
        [faHashtag, '#sales', true],
        [faDatabase, 'CRM · contacts and deals', true],
        [faFolderOpen, 'Docs › Sales playbook', true],
        [faLock, '#leadership', false],
        [faLock, 'Finance spreadsheets', false],
      ]
      return (
        <>
          <Head icon={faKey} sub="What Finn can see and use" title="Access" />
          {grants.map(([icon, label, granted], i) => {
            const decided = tick > i
            return (
              <div className={granted ? 'n-cp-grant' : 'n-cp-grant n-cp-grant-closed'} key={label}>
                <FontAwesomeIcon icon={icon} />
                <span>{label}</span>
                <span className={on(decided && granted, 'n-cp-switch')}><i /></span>
                <em className={on(decided, 'n-cp-grant-state')}>{granted ? 'Granted' : 'Not granted'}</em>
              </div>
            )
          })}
        </>
      )
    }
    case 'sso': {
      const people = [['Alex Morgan', 'Leadership'], ['Emma Wilson', 'Sales'], ['Daniel Hart', 'Engineering']]
      return (
        <>
          <Head icon={faUsers} sub="Your identity provider" title="Single sign-on" />
          <div className={on(tick >= 1, 'n-cp-sso')}>
            <span className="n-cp-sso-dot" />
            {tick >= 1 ? 'Connected to your SSO · SAML' : 'Connecting…'}
          </div>
          {people.map(([name, team], i) => (
            <div className={on(tick >= i + 2, 'n-cp-person')} key={name}>
              <span className="n-cp-face">{name?.split(' ').map((part) => part[0]).join('')}</span>
              <b>{name}</b>
              <em>{team}</em>
            </div>
          ))}
          <div className={on(tick >= 5, 'n-cp-result')}>
            Synced 48 people in 6 teams · no second copy
            <FontAwesomeIcon className="n-cp-ok" icon={faCheck} />
          </div>
        </>
      )
    }
    case 'host': {
      const checks: [IconDefinition, string][] = [
        [faDatabase, 'Database · your PostgreSQL'],
        [faHardDrive, 'Files · your storage bucket'],
        [faMicrochip, 'Models · your own AI accounts'],
      ]
      return (
        <>
          <Head icon={faServer} sub="Frankfurt · EU" title="nessie.unlikeotherai.com" />
          <div className={on(tick >= 1, 'n-cp-server')}>
            <span className="n-cp-lights"><i /><i /><i /></span>
            Your servers · your data stays here
          </div>
          {checks.map(([icon, label], i) => (
            <div className={on(tick >= i + 2, 'n-cp-check')} key={label}>
              <FontAwesomeIcon icon={icon} />
              {label}
              <FontAwesomeIcon className="n-cp-ok" icon={faCheck} />
            </div>
          ))}
          <div className={on(tick >= 5, 'n-cp-result')}>
            Free for your organisation’s internal use
            <FontAwesomeIcon className="n-cp-ok" icon={faCheck} />
          </div>
        </>
      )
    }
  }
}
