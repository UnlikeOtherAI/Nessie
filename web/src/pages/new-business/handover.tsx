// What the salesperson receives: the agent's message offering the meeting,
// and the brief it wrote, with the buyer's contact details and the files it
// prepared, so the meeting is ready rather than described. Drawn, not
// photographed, so the words are the reader's language; the names, the
// contact details and the times are an example and stay as typed.
import {
  faCalendarCheck,
  faDownload,
  faEnvelope,
  faFileLines,
  faPaperclip,
  faPhone,
} from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { Fragment, type ReactNode } from 'react'

import { useCopy } from '../../i18n/catalog'
import { agent, briefFiles, buyer, company, person } from './example'
import { Timeline } from './timeline'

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
          {brief.rows.map((row, i) => (
            <Fragment key={row.label}>
              <div className="n-nb-brief-row">
                <dt>{row.label}</dt>
                <dd>{row.text}</dd>
              </div>
              {/* Straight after who she is: how to reach her. */}
              {i === 0 ? (
                <div className="n-nb-brief-row">
                  <dt>{brief.contact}</dt>
                  <dd className="n-nb-contact">
                    <span dir="ltr"><FontAwesomeIcon aria-hidden="true" icon={faEnvelope} />{buyer.email}</span>
                    <span dir="ltr"><FontAwesomeIcon aria-hidden="true" icon={faPhone} />{buyer.phone}</span>
                  </dd>
                </div>
              ) : null}
            </Fragment>
          ))}
        </dl>
        {/* What the agent prepared, attached: drawn as files, not links, because the brief is an example. */}
        <div className="n-nb-files">
          <p className="n-nb-files-title">{brief.files.title}</p>
          <ul>
            {briefFiles.map(({ key, type }) => (
              <li className="n-nb-file" key={key}>
                <span className={`n-nb-file-type n-nb-file-${type.toLowerCase()}`}>{type}</span>
                <span className="n-nb-file-name">{brief.files[key]}</span>
                <FontAwesomeIcon aria-hidden="true" className="n-nb-file-get" icon={faDownload} />
              </li>
            ))}
          </ul>
        </div>
        <p className="n-nb-brief-source">{brief.source}</p>
      </figure>

      <Timeline />
    </div>
  )
}
