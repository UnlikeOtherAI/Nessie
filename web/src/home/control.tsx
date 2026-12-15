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
import { fill, type Catalogs } from '../i18n/catalog'
import { Rich } from '../i18n/rich'
import { agentAddress, useControlCopy, type ControlId } from './content'

type PanelCopy = Catalogs['home']['control']['panel']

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
  const control = useControlCopy()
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
              <Panel copy={control.panel} id={item.id} tick={tick} />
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

function Panel({ copy, id, tick }: { copy: PanelCopy; id: ControlId; tick: number }) {
  switch (id) {
    case 'hire':
      return (
        <>
          <Head icon={faUserPlus} sub={copy.hire.sub} title={copy.hire.title} />
          <Field label={copy.hire.name} typed={tick >= 1} value={copy.hire.agentName} />
          <Field label={copy.hire.role} typed={tick >= 2} value={copy.hire.agentRole} />
          <Field label={copy.hire.responsible} typed={tick >= 3} value={copy.hire.person} />
          <div className={on(tick >= 4, 'n-cp-note')}>
            <FontAwesomeIcon icon={faEnvelope} /> <Rich text={fill(copy.hire.address, { address: agentAddress })} />
          </div>
          <div className={on(tick >= 5, 'n-cp-result')}>
            <span className="n-cp-agent"><FontAwesomeIcon icon={faHandshake} /></span>
            {copy.hire.joined}
            <FontAwesomeIcon className="n-cp-ok" icon={faCheck} />
          </div>
        </>
      )
    case 'scope': {
      const grants: [IconDefinition, keyof PanelCopy['scope']['grants'], boolean][] = [
        [faHashtag, 'sales', true],
        [faDatabase, 'crm', true],
        [faFolderOpen, 'playbook', true],
        [faLock, 'leadership', false],
        [faLock, 'finance', false],
      ]
      return (
        <>
          <Head icon={faKey} sub={copy.scope.sub} title={copy.scope.title} />
          {grants.map(([icon, grant, granted], i) => {
            const decided = tick > i
            return (
              <div className={granted ? 'n-cp-grant' : 'n-cp-grant n-cp-grant-closed'} key={grant}>
                <FontAwesomeIcon icon={icon} />
                <span>{copy.scope.grants[grant]}</span>
                <span className={on(decided && granted, 'n-cp-switch')}><i /></span>
                <em className={on(decided, 'n-cp-grant-state')}>{granted ? copy.scope.granted : copy.scope.notGranted}</em>
              </div>
            )
          })}
        </>
      )
    }
    case 'sso':
      return (
        <>
          <Head icon={faUsers} sub={copy.sso.sub} title={copy.sso.title} />
          <div className={on(tick >= 1, 'n-cp-sso')}>
            <span className="n-cp-sso-dot" />
            {tick >= 1 ? copy.sso.connected : copy.sso.connecting}
          </div>
          {copy.sso.people.map(({ name, team }, i) => (
            <div className={on(tick >= i + 2, 'n-cp-person')} key={name}>
              <span className="n-cp-face">{name.split(' ').map((part) => part[0]).join('')}</span>
              <b>{name}</b>
              <em>{team}</em>
            </div>
          ))}
          <div className={on(tick >= 5, 'n-cp-result')}>
            {copy.sso.synced}
            <FontAwesomeIcon className="n-cp-ok" icon={faCheck} />
          </div>
        </>
      )
    case 'host': {
      const checks: [IconDefinition, keyof PanelCopy['host']['checks']][] = [
        [faDatabase, 'database'],
        [faHardDrive, 'files'],
        [faMicrochip, 'models'],
      ]
      return (
        <>
          <Head icon={faServer} sub={copy.host.sub} title="nessie.works" />
          <div className={on(tick >= 1, 'n-cp-server')}>
            <span className="n-cp-lights"><i /><i /><i /></span>
            {copy.host.servers}
          </div>
          {checks.map(([icon, check], i) => (
            <div className={on(tick >= i + 2, 'n-cp-check')} key={check}>
              <FontAwesomeIcon icon={icon} />
              {copy.host.checks[check]}
              <FontAwesomeIcon className="n-cp-ok" icon={faCheck} />
            </div>
          ))}
          <div className={on(tick >= 5, 'n-cp-result')}>
            {copy.host.free}
            <FontAwesomeIcon className="n-cp-ok" icon={faCheck} />
          </div>
        </>
      )
    }
  }
}
