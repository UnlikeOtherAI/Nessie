// Sign-up for a family. Three answers a parent can give without thinking,
// then the app's own sign-in, which carries them into family setup. Nothing is
// stored here: the answers travel in the address the button opens.

import { faArrowRight, faMinus, faPlus } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useId, useState, type FormEvent } from 'react'

import { useCopy } from '../i18n/catalog'
import { FamilyShell } from './chrome'
import { familySignUpUrl, helpTopics, workSiteUrl, type HelpTopic } from './content'
import { Helper, type HelperKey } from './helper'

const topicHelpers: Record<HelpTopic, HelperKey> = {
  calendar: 'tick',
  chat: 'nessie',
  homework: 'digit',
  paperwork: 'clip',
  shopping: 'basil',
}

const MAX_MEMBERS = 6

function Counter({ fewer, label, min, more, onChange, room, value }: {
  fewer: string
  label: string
  min: number
  more: string
  onChange: (value: number) => void
  /** How many more people the family has room for. */
  room: number
  value: number
}) {
  return (
    <div className="f-counter">
      <span className="f-counter-label">{label}</span>
      <button aria-label={`${label}: ${fewer}`} disabled={value <= min} onClick={() => onChange(value - 1)} type="button">
        <FontAwesomeIcon icon={faMinus} />
      </button>
      <output aria-live="polite">{value}</output>
      <button aria-label={`${label}: ${more}`} disabled={room <= 0} onClick={() => onChange(value + 1)} type="button">
        <FontAwesomeIcon icon={faPlus} />
      </button>
    </div>
  )
}

export function FamilyStart() {
  const copy = useCopy('familyStart')
  const nameId = useId()
  const [name, setName] = useState('')
  const [adults, setAdults] = useState(2)
  const [children, setChildren] = useState(2)
  const [help, setHelp] = useState<readonly HelpTopic[]>([])
  const room = MAX_MEMBERS - adults - children

  const toggle = (topic: HelpTopic) =>
    setHelp((chosen) => (chosen.includes(topic) ? chosen.filter((entry) => entry !== topic) : [...chosen, topic]))

  const submit = (event: FormEvent) => {
    event.preventDefault()
    window.location.assign(familySignUpUrl({ adults, children, help, name }, window.location.origin))
  }

  return (
    <FamilyShell>
      <main className="f-start">
        <div className="f-container f-start-grid">
          <form className="f-card f-start-form" onSubmit={submit}>
            <h1 className="f-h2">{copy.title}</h1>
            <p className="f-lede">{copy.lede}</p>

            <div className="f-field">
              <label htmlFor={nameId}>{copy.name.label}</label>
              <input
                autoComplete="off"
                id={nameId}
                maxLength={60}
                onChange={(event) => setName(event.target.value)}
                placeholder={copy.name.placeholder}
                required
                type="text"
                value={name}
              />
              <p className="f-hint">{copy.name.hint}</p>
            </div>

            <fieldset className="f-field">
              <legend>{copy.who.label}</legend>
              <div className="f-counters">
                <Counter
                  fewer={copy.who.fewer}
                  label={copy.who.adults}
                  min={1}
                  more={copy.who.more}
                  onChange={setAdults}
                  room={room}
                  value={adults}
                />
                <Counter
                  fewer={copy.who.fewer}
                  label={copy.who.children}
                  min={0}
                  more={copy.who.more}
                  onChange={setChildren}
                  room={room}
                  value={children}
                />
              </div>
              <p className="f-hint">{copy.who.hint}</p>
            </fieldset>

            <fieldset className="f-field">
              <legend>{copy.help.label}</legend>
              <div className="f-topics">
                {helpTopics.map((topic) => (
                  <label className={help.includes(topic) ? 'f-topic f-topic-on' : 'f-topic'} key={topic}>
                    <input checked={help.includes(topic)} onChange={() => toggle(topic)} type="checkbox" />
                    <Helper name={topicHelpers[topic]} size={44} />
                    {copy.help[topic]}
                  </label>
                ))}
              </div>
              <p className="f-hint">{copy.help.hint}</p>
            </fieldset>

            <button className="f-btn f-btn-block" type="submit">
              {copy.submit} <FontAwesomeIcon icon={faArrowRight} />
            </button>
            <p className="f-card-note">{copy.note}</p>
          </form>

          <aside className="f-start-side">
            <div className="f-start-next">
              <h2>{copy.next.title}</h2>
              <ol>
                <li>{copy.next.signIn}</li>
                <li>{copy.next.invite}</li>
                <li>{copy.next.helpers}</li>
              </ol>
            </div>
            <div className="f-start-work">
              <h2>{copy.work.title}</h2>
              <p>{copy.work.text}</p>
              <a href={workSiteUrl}>{copy.work.cta} <FontAwesomeIcon icon={faArrowRight} /></a>
            </div>
          </aside>
        </div>
      </main>
    </FamilyShell>
  )
}
