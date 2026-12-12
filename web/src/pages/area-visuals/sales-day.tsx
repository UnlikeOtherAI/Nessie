// A salesperson's eight-hour day, before and after agents take the legwork:
// the argument of /sales ("Most of a sales day is not selling") as two bars.
// An illustration, not a measurement, and its note says so.
import type { CSSProperties } from 'react'

import { fill, useCopy } from '../../i18n/catalog'

type Part = 'legwork' | 'approve' | 'talk'

/** Hours of an eight-hour day, in the order they are drawn. */
const days: { key: 'before' | 'after'; parts: [Part, number][] }[] = [
  { key: 'before', parts: [['legwork', 6], ['talk', 2]] },
  { key: 'after', parts: [['legwork', 1], ['approve', 1], ['talk', 6]] },
]

const parts: Part[] = ['legwork', 'approve', 'talk']

export const SalesDay = () => {
  const { day } = useCopy('sales')
  return (
    <figure className="n-av n-av-day">
      <p className="n-av-title">{day.title}</p>
      <ul className="n-av-day-rows">
        {days.map(({ key, parts: hours }) => (
          <li className="n-av-day-row" key={key}>
            <span className="n-av-heading">{day[key]}</span>
            <span className="n-av-day-bar">
              {hours.map(([part, count]) => (
                <span
                  className={`n-av-day-part n-av-part-${part}`}
                  key={part}
                  style={{ '--n-av-hours': count } as CSSProperties}
                  title={day[part]}
                >
                  <span aria-hidden="true">{fill(day.hours, { count })}</span>
                  <span className="n-av-sr">{`${day[part]}: ${fill(day.hours, { count })}`}</span>
                </span>
              ))}
            </span>
          </li>
        ))}
      </ul>
      <p aria-hidden="true" className="n-av-keys">
        {parts.map((part) => (
          <span className="n-av-key" key={part}><i className={`n-av-swatch n-av-part-${part}`} />{day[part]}</span>
        ))}
      </p>
      <figcaption>{day.note}</figcaption>
    </figure>
  )
}
