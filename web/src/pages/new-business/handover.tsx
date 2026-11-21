// What the salesperson receives: the agent's message offering the meeting,
// and the brief it wrote. Drawn, not photographed, so the words are the
// reader's language; the names and the times are an example and stay as typed.
import { faCalendarCheck, faFileLines, faPaperclip } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import type { ReactNode } from 'react'

import { useCopy } from '../../i18n/catalog'

const agent = 'Scout'
const person = { initials: 'PS', name: 'Priya Shah' }
const company = 'Northway Group'

const Message = ({ children, from, role, time }: {
  children: ReactNode
  from: 'agent' | 'person'
  role?: string
  time: string
}) => (
  <li className="n-nb-msg">
    <span aria-hidden="true" className={from === 'agent' ? 'n-nb-avatar n-nb-avatar-agent' : 'n-nb-avatar'}>
      {from === 'agent' ? agent.slice(0, 1) : person.initials}
    </span>
    <div>
      <p className="n-nb-msg-head">
        <strong>{from === 'agent' ? agent : person.name}</strong>
        {role ? <span className="n-nb-tag">{role}</span> : null}
        <span className="n-nb-msg-time">{time}</span>
      </p>
      {children}
    </div>
  </li>
)

export const Handover = () => {
  const { brief, example, thread } = useCopy('newBusiness').handover
  return (
    <div className="n-nb-handover-grid">
      {/* Beside a real customer's line, an invented one says that it is invented. */}
      <p className="n-nb-example">{example}</p>
      <figure aria-label={thread.label} className="n-nb-window">
        <ol className="n-nb-msgs">
          <Message from="agent" role={thread.role} time="09:12">
            <p>{thread.offer}</p>
          </Message>
          <Message from="person" time="09:14">
            <p>{thread.accept}</p>
          </Message>
          <Message from="agent" role={thread.role} time="09:14">
            <p>{thread.booked}</p>
            <p className="n-nb-chips">
              <span className="n-nb-chip n-nb-chip-done">
                <FontAwesomeIcon aria-hidden="true" icon={faCalendarCheck} /> {thread.chip}
              </span>
              <span className="n-nb-chip">
                <FontAwesomeIcon aria-hidden="true" icon={faPaperclip} /> {brief.title}
              </span>
            </p>
          </Message>
        </ol>
      </figure>

      <figure className="n-nb-window">
        <figcaption className="n-nb-window-bar">
          <span aria-hidden="true" className="n-nb-icon n-nb-icon-small"><FontAwesomeIcon icon={faFileLines} /></span>
          <span>
            <strong>{brief.title}</strong>
            <span className="n-nb-window-sub">{company} · {brief.when}</span>
          </span>
        </figcaption>
        <dl className="n-nb-brief">
          {brief.rows.map((row) => (
            <div className="n-nb-brief-row" key={row.label}>
              <dt>{row.label}</dt>
              <dd>{row.text}</dd>
            </div>
          ))}
        </dl>
        <p className="n-nb-brief-source">{brief.source}</p>
      </figure>
    </div>
  )
}
