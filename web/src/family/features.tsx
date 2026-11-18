// The helpers, then the four things a family does with them, each beside a
// small picture of the screen it happens on.

import { faCamera, faCheck, faEye, faKey, faLock } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import type { ReactNode } from 'react'

import { useCopy } from '../i18n/catalog'
import { helperOrder } from './content'
import { Helper, helperColour } from './helper'
import { PersonDot } from './hero'

export function Helpers() {
  const copy = useCopy('family').helpers
  return (
    <section className="f-section" id="helpers">
      <div className="f-container">
        <p className="f-kicker">{copy.kicker}</p>
        <h2 className="f-h2">{copy.title}</h2>
        <p className="f-lede">{copy.lede}</p>
        <ul className="f-helpers">
          {helperOrder.map((key) => {
            const item = copy.items[key]
            return (
              <li className="f-helper-card" key={key}>
                <Helper alt="" name={key} size={92} />
                <h3>{item.name}</h3>
                <p className="f-helper-role" style={{ color: helperColour(key) }}>{item.role}</p>
                <p>{item.text}</p>
              </li>
            )
          })}
        </ul>
        <p className="f-helpers-note"><FontAwesomeIcon icon={faEye} /> {copy.note}</p>
      </div>
    </section>
  )
}

function Feature({ children, flip = false, kicker, text, title }: {
  children: ReactNode
  flip?: boolean
  kicker: string
  text: string
  title: string
}) {
  return (
    <div className={flip ? 'f-feature f-feature-flip' : 'f-feature'}>
      <div className="f-feature-copy">
        <p className="f-kicker">{kicker}</p>
        <h2 className="f-h2">{title}</h2>
        <p className="f-lede">{text}</p>
      </div>
      <div className="f-feature-art">{children}</div>
    </div>
  )
}

function ShopArt() {
  const copy = useCopy('family').features.shop
  const fromPhoto = [copy.milk, copy.yoghurt]
  const usual = [copy.eggs, copy.bananas, copy.pasta]
  return (
    <div className="f-card f-shop">
      <div className="f-card-head">
        <Helper name="basil" size={44} />
        <strong>{copy.listTitle}</strong>
      </div>
      <p className="f-list-group"><FontAwesomeIcon icon={faCamera} /> {copy.fromPhoto}</p>
      <ul className="f-list">
        {fromPhoto.map((item) => <li key={item}><span className="f-tick" />{item}</li>)}
      </ul>
      <p className="f-list-group">{copy.usual}</p>
      <ul className="f-list">
        {usual.map((item) => <li key={item}><span className="f-tick" />{item}</li>)}
      </ul>
      <span className="f-btn f-btn-small f-btn-block">{copy.order}</span>
      <p className="f-card-note"><FontAwesomeIcon icon={faLock} /> {copy.waiting}</p>
    </div>
  )
}

function CalendarArt() {
  const copy = useCopy('family').features.calendar
  const days: { day: string; events: { label: string; tone: string }[] }[] = [
    { day: copy.mon, events: [{ label: copy.football, tone: 'orange' }, { label: copy.dadCooks, tone: 'blue' }] },
    { day: copy.tue, events: [{ label: copy.mumAway, tone: 'violet' }] },
    { day: copy.wed, events: [{ label: copy.swimming, tone: 'pink' }, { label: copy.parentsEvening, tone: 'violet' }] },
    { day: copy.thu, events: [{ label: copy.delivery, tone: 'yellow' }, { label: copy.football, tone: 'orange' }] },
    { day: copy.fri, events: [{ label: copy.dentist, tone: 'pink' }] },
  ]
  return (
    <div className="f-card f-cal">
      <div className="f-cal-grid">
        {days.map(({ day, events }) => (
          <div className="f-cal-day" key={day}>
            <span className="f-cal-name">{day}</span>
            {events.map((event) => (
              <span className={`f-cal-event f-tone-${event.tone}`} key={event.label}>{event.label}</span>
            ))}
          </div>
        ))}
      </div>
      <p className="f-cal-note"><Helper alt="" name="tick" size={36} /> {copy.clash}</p>
    </div>
  )
}

function HomeworkArt() {
  const family = useCopy('family')
  const copy = family.features.homework
  const tom = family.people.tom
  return (
    <div className="f-card f-homework">
      <div className="f-msg f-msg-own"><div className="f-bubble f-bubble-own">{copy.tom1}</div><PersonDot name={tom} person="tom" /></div>
      <div className="f-msg"><span className="f-helper-face"><Helper name="digit" size={40} /></span><div className="f-bubble">{copy.digit1}</div></div>
      <div className="f-msg f-msg-own"><div className="f-bubble f-bubble-own">{copy.tom2}</div><PersonDot name={tom} person="tom" /></div>
      <div className="f-msg"><span className="f-helper-face"><Helper name="digit" size={40} /></span><div className="f-bubble">{copy.digit2}</div></div>
      <p className="f-card-note"><FontAwesomeIcon icon={faEye} /> {copy.visible}</p>
    </div>
  )
}

function SafeArt() {
  const copy = useCopy('family').features.safe
  const entries = [copy.council, copy.broadband, copy.passports, copy.school]
  return (
    <div className="f-card f-safe">
      <div className="f-card-head">
        <span className="f-safe-icon"><FontAwesomeIcon icon={faLock} /></span>
        <strong>{copy.safeTitle}</strong>
        <span className="f-pill">{copy.grownUps}</span>
      </div>
      <ul className="f-safe-list">
        {entries.map((entry) => (
          <li key={entry}><FontAwesomeIcon icon={faKey} /> {entry} <span aria-hidden="true">••••••</span></li>
        ))}
      </ul>
      <p className="f-cal-note"><Helper name="clip" size={36} /> {copy.reminder}</p>
    </div>
  )
}

export function Features() {
  const copy = useCopy('family').features
  return (
    <section className="f-section f-features">
      <div className="f-container">
        <Feature {...copy.shop}><ShopArt /></Feature>
        <Feature flip {...copy.calendar}><CalendarArt /></Feature>
        <Feature {...copy.homework}><HomeworkArt /></Feature>
        <Feature flip {...copy.safe}><SafeArt /></Feature>
      </div>
    </section>
  )
}

/** A ticked row in a list of what is included. */
export function Included({ children }: { children: ReactNode }) {
  return <li><FontAwesomeIcon className="f-check" icon={faCheck} />{children}</li>
}
