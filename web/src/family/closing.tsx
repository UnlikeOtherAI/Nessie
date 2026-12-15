// What a parent needs settled before starting: what they can see and decide,
// how setup goes, what it costs and the questions they would otherwise email.

import {
  faBell, faChevronRight, faEye, faPenToSquare, faPlus, faUserCheck, type IconDefinition,
} from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'

import { useCopy } from '../i18n/catalog'
import { LocalLink } from '../i18n/paths'
import { startPath } from './content'
import { Included } from './features'
import { Helper } from './helper'

const pointIcons: Record<'read' | 'rules' | 'alerts' | 'choose', IconDefinition> = {
  alerts: faBell,
  choose: faUserCheck,
  read: faEye,
  rules: faPenToSquare,
}

const pointOrder = ['read', 'rules', 'alerts', 'choose'] as const

export function Parents() {
  const copy = useCopy('family').parents
  return (
    <section className="f-parents" id="parents">
      <div className="f-container">
        <p className="f-kicker">{copy.kicker}</p>
        <h2 className="f-h2">{copy.title}</h2>
        <p className="f-lede">{copy.lede}</p>
        <div className="f-parents-grid">
          <ul className="f-points">
            {pointOrder.map((key) => (
              <li key={key}>
                <span className="f-point-icon"><FontAwesomeIcon icon={pointIcons[key]} /></span>
                <div>
                  <h3>{copy.points[key].title}</h3>
                  <p>{copy.points[key].text}</p>
                </div>
              </li>
            ))}
          </ul>
          <div className="f-parents-art">
            <div className="f-card f-rules">
              <strong>{copy.rulesTitle}</strong>
              <ul>
                <li>{copy.rule1}</li>
                <li>{copy.rule2}</li>
                <li>{copy.rule3}</li>
              </ul>
              <span className="f-rule-add"><FontAwesomeIcon icon={faPlus} /> {copy.addRule}</span>
            </div>
            <div className="f-card f-transcript">
              <Helper alt="" name="digit" size={48} />
              <div>
                <strong>{copy.transcriptTitle}</strong>
                <span>{copy.transcriptWhen}</span>
                <span>{copy.transcriptNote}</span>
              </div>
              <span className="f-transcript-open">{copy.open} <FontAwesomeIcon icon={faChevronRight} /></span>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

const stepOrder = ['start', 'invite', 'pick'] as const

export function HowItWorks() {
  const family = useCopy('family')
  const copy = family.how
  return (
    <section className="f-section" id="how">
      <div className="f-container">
        <p className="f-kicker">{copy.kicker}</p>
        <h2 className="f-h2">{copy.title}</h2>
        <ol className="f-steps">
          {stepOrder.map((key, index) => (
            <li key={key}>
              <span className="f-step-number">{index + 1}</span>
              <h3>{copy.steps[key].title}</h3>
              <p>{copy.steps[key].text}</p>
            </li>
          ))}
        </ol>
        <div className="f-apps">
          <h3>{family.apps.title}</h3>
          <p>{family.apps.text}</p>
        </div>
      </div>
    </section>
  )
}

const planOrder = ['family', 'plus', 'max'] as const

export function Price() {
  const copy = useCopy('family').pricing
  return (
    <section className="f-section f-price-section" id="price">
      <div className="f-container">
        <p className="f-kicker">{copy.kicker}</p>
        <h2 className="f-h2">{copy.title}</h2>
        <p className="f-lede">{copy.lede}</p>
        <div className="f-plans">
          {planOrder.map((key) => {
            const plan = copy.plans[key]
            const first = key === 'family'
            return (
              <article className={first ? 'f-card f-plan f-plan-first' : 'f-card f-plan'} key={key}>
                <h3>{plan.name}</h3>
                <p className="f-price-amount"><strong>{plan.amount}</strong> {copy.unit}</p>
                <p className="f-plan-text">{plan.text}</p>
                <ul className="f-included"><Included>{plan.credit}</Included></ul>
                <LocalLink className={first ? 'f-btn f-btn-block' : 'f-btn f-btn-quiet f-btn-block'} to={startPath}>
                  {copy.cta}
                </LocalLink>
              </article>
            )
          })}
        </div>
        <div className="f-every">
          <h3>{copy.includedTitle}</h3>
          <ul className="f-included">
            {copy.included.map((feature) => <Included key={feature}>{feature}</Included>)}
          </ul>
          <p>{copy.adults}</p>
          <p>{copy.topUps}</p>
        </div>
        <p className="f-note">{copy.note}</p>
      </div>
    </section>
  )
}

const questionOrder = [
  'age', 'email', 'know', 'private', 'outside', 'relatives', 'usage', 'languages', 'work',
] as const

export function Questions() {
  const copy = useCopy('family').faq
  return (
    <section className="f-section f-faq">
      <div className="f-container f-faq-inner">
        <h2 className="f-h2">{copy.title}</h2>
        {questionOrder.map((key) => (
          <details key={key}>
            <summary>{copy.items[key].q}</summary>
            <p>{copy.items[key].a}</p>
          </details>
        ))}
      </div>
    </section>
  )
}

export function FinalCall() {
  const copy = useCopy('family').final
  return (
    <section className="f-final">
      <div className="f-container">
        <div className="f-final-cast" aria-hidden="true">
          <Helper name="basil" size={72} />
          <Helper name="nessie" size={96} />
          <Helper name="tick" size={72} />
        </div>
        <h2 className="f-h2">{copy.title}</h2>
        <LocalLink className="f-btn f-btn-light" to={startPath}>{copy.cta}</LocalLink>
        <p className="f-note">{copy.note}</p>
      </div>
    </section>
  )
}
