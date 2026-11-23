// How the lead in the example got warm: three weeks on one line, the agent's
// emails and texts above, the buyer's replies below, ending on the day the
// meeting was booked. It shows the follow-up no salesperson has the time for.
// Time runs with the reading direction, so an Arabic reader sees it from the right.
import {
  faCalendarCheck,
  faCommentSms,
  faEnvelope,
  faReply,
  faTimeline,
  type IconDefinition,
} from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'

import { useCopy } from '../../i18n/catalog'
import { agent, company, conversation, type Contact } from './example'

const icons: Record<Contact, IconDefinition> = {
  email: faEnvelope,
  meeting: faCalendarCheck,
  reply: faReply,
  text: faCommentSms,
}

const days = 21
/** The middle of a day's slot along the line, as a share of it. */
const at = (day: number) => `${((day - 0.5) / days) * 100}%`

const Lane = ({ kinds, labels, name }: { kinds: Contact[]; labels: Record<Contact, string>; name: string }) => (
  <div className="n-nb-lane">
    <span className="n-nb-lane-name">{name}</span>
    <ol className="n-nb-lane-track">
      {conversation.filter(({ kind }) => kinds.includes(kind)).map(({ day, kind }) => (
        <li className={`n-nb-event n-nb-event-${kind}`} key={day} style={{ insetInlineStart: at(day) }}>
          <span aria-label={labels[kind]} role="img" title={labels[kind]}>
            <FontAwesomeIcon aria-hidden="true" icon={icons[kind]} />
          </span>
        </li>
      ))}
    </ol>
  </div>
)

export const Timeline = () => {
  const { timeline } = useCopy('newBusiness').handover
  return (
    <figure aria-label={timeline.title} className="n-nb-window n-nb-timeline">
      <figcaption className="n-nb-window-bar">
        <span aria-hidden="true" className="n-nb-icon n-nb-icon-small"><FontAwesomeIcon icon={faTimeline} /></span>
        <span>
          <strong>{timeline.title}</strong>
          <span className="n-nb-window-sub">{company} · {timeline.span}</span>
        </span>
      </figcaption>
      <div className="n-nb-lanes">
        <Lane kinds={['email', 'text', 'meeting']} labels={timeline.legend} name={agent} />
        <Lane kinds={['reply']} labels={timeline.legend} name={company} />
        <div aria-hidden="true" className="n-nb-weeks">
          {timeline.weeks.map((week) => <span key={week}>{week}</span>)}
        </div>
      </div>
      <ul className="n-nb-legend">
        {(['email', 'text', 'reply', 'meeting'] as const).map((kind) => (
          <li className={`n-nb-event-${kind}`} key={kind}>
            <span aria-hidden="true" className="n-nb-legend-mark"><FontAwesomeIcon icon={icons[kind]} /></span>
            {timeline.legend[kind]}
          </li>
        ))}
      </ul>
    </figure>
  )
}
