// The first screen: the promise in one sentence, and the family chat it
// describes, with two helpers doing something useful in it.

import { faCamera } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import type { ReactNode } from 'react'

import { useCopy } from '../i18n/catalog'
import { LocalLink } from '../i18n/paths'
import { startPath } from './content'
import { Helper, helperColour, type HelperKey } from './helper'

type PersonKey = 'mum' | 'dad' | 'tom' | 'ella'

const personColours: Record<PersonKey, string> = {
  dad: '#0266fa',
  ella: '#ff2e8b',
  mum: '#7c5cff',
  tom: '#ff8a3d',
}

const initial = (name: string) => Array.from(name)[0] ?? ''

/** A family member's avatar: their colour and first letter. */
export function PersonDot({ name, person }: { name: string; person: PersonKey }) {
  return <span aria-hidden="true" className="f-person" style={{ background: personColours[person] }}>{initial(name)}</span>
}

function PersonLine({ children, person }: { children: ReactNode; person: PersonKey }) {
  const name = useCopy('family').people[person]
  return (
    <div className="f-msg">
      <PersonDot name={name} person={person} />
      <div className="f-msg-body">
        <span className="f-msg-name">{name}</span>
        <div className="f-bubble">{children}</div>
      </div>
    </div>
  )
}

function HelperLine({ children, helper }: { children: ReactNode; helper: HelperKey }) {
  const copy = useCopy('family')
  return (
    <div className="f-msg f-msg-helper">
      <span className="f-helper-face"><Helper loading="eager" alt="" name={helper} size={40} /></span>
      <div className="f-msg-body">
        <span className="f-msg-name" style={{ color: helperColour(helper) }}>
          {copy.helpers.items[helper].name}
          <em>{copy.hero.chat.helper}</em>
        </span>
        <div className="f-bubble f-bubble-helper">{children}</div>
      </div>
    </div>
  )
}

function FamilyChat() {
  const chat = useCopy('family').hero.chat
  return (
    <div className="f-chat">
      <div className="f-chat-head">
        <span className="f-chat-family">{chat.family}</span>
        <span className="f-chat-label">{chat.label}</span>
      </div>
      <div className="f-chat-body">
        <PersonLine person="mum">{chat.mum}</PersonLine>
        <PersonLine person="dad">{chat.dad}</PersonLine>
        <HelperLine helper="tick">{chat.tick}</HelperLine>
        <PersonLine person="tom">
          <span className="f-photo"><FontAwesomeIcon icon={faCamera} /> {chat.photo}</span>
          {chat.tom}
        </PersonLine>
        <HelperLine helper="basil">
          {chat.basil}
          <span className="f-choices">
            <span className="f-choice f-choice-yes">{chat.yes}</span>
            <span className="f-choice">{chat.listOnly}</span>
          </span>
        </HelperLine>
      </div>
    </div>
  )
}

/** Helpers bobbing in the loch along the bottom edge of the hero. */
function Loch() {
  return (
    <div aria-hidden="true" className="f-loch">
      <Helper loading="eager" alt="" className="f-swim f-swim-a" name="digit" size={84} />
      <Helper loading="eager" alt="" className="f-swim f-swim-b" name="lingo" size={64} />
      <Helper loading="eager" alt="" className="f-swim f-swim-c" name="nessie" size={104} />
      <Helper loading="eager" alt="" className="f-swim f-swim-d" name="coach" size={60} />
      <Helper loading="eager" alt="" className="f-swim f-swim-e" name="atom" size={76} />
      <svg className="f-loch-water" preserveAspectRatio="none" viewBox="0 0 1200 60">
        <path d="M0 22C100 2 200 2 300 22S500 42 600 22S800 2 900 22S1100 42 1200 22V60H0Z" />
      </svg>
    </div>
  )
}

export function FamilyHero() {
  const hero = useCopy('family').hero
  return (
    <section className="f-hero">
      <div className="f-container f-hero-grid">
        <div className="f-hero-copy">
          <h1 className="f-h1">{hero.title}</h1>
          <p className="f-lede">{hero.lede}</p>
          <div className="f-actions">
            <LocalLink className="f-btn" to={startPath}>{hero.cta}</LocalLink>
            <LocalLink className="f-btn f-btn-quiet" to="#how">{hero.secondary}</LocalLink>
          </div>
          <p className="f-note">{hero.note}</p>
        </div>
        <FamilyChat />
      </div>
      <Loch />
    </section>
  )
}
