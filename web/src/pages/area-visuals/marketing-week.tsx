// One marketing agent's example week, drawn: the posts it drafted, the ones a
// person approved and the ones published, then the comments it answered each
// day and the ones it brought to a person. It illustrates the "What a
// marketing agent does in a week" list on /marketing; it is not a
// measurement, and its note says so.
import type { CSSProperties } from 'react'

import { useCopy } from '../../i18n/catalog'
import { Hidden } from './parts'

const posts = { approved: 5, drafted: 7, published: 5 }

/** Monday to Sunday: [answered by the agent, brought to a person]. */
const comments: [number, number][] = [[4, 1], [3, 0], [6, 1], [2, 0], [5, 2], [7, 1], [3, 0]]
const busiest = Math.max(...comments.map(([answered, brought]) => answered + brought))

const share = (count: number, of: number) => ({ '--n-av-share': `${(count / of) * 100}%` }) as CSSProperties

export const MarketingWeek = () => {
  const { week } = useCopy('marketing')
  const bars = [
    { count: posts.drafted, key: 'drafted', label: week.drafted },
    { count: posts.approved, key: 'approved', label: week.approved },
    { count: posts.published, key: 'published', label: week.published },
  ]
  return (
    <figure className="n-av n-av-week">
      <p className="n-av-title">{week.title}</p>
      <div className="n-av-pair">
        <div className="n-av-panel">
          <p className="n-av-heading">{week.posts}</p>
          <ul className="n-av-bars">
            {bars.map(({ count, key, label }) => (
              <li className={`n-av-bar n-av-bar-${key}`} key={key}>
                <span className="n-av-bar-label">{label}</span>
                <span className="n-av-bar-track">
                  <span className="n-av-bar-fill" style={share(count, posts.drafted)} />
                  <b>{count}</b>
                </span>
              </li>
            ))}
          </ul>
        </div>
        <div className="n-av-panel">
          <p className="n-av-heading">{week.comments}</p>
          <ol className="n-av-days">
            {comments.map(([answered, brought], day) => (
              <li key={week.days[day]}>
                <span aria-hidden="true" className="n-av-day-stack">
                  <i className="n-av-brought" style={share(brought, busiest)} />
                  <i className="n-av-answered" style={share(answered, busiest)} />
                </span>
                <span className="n-av-day-name">{week.days[day]}</span>
                <Hidden>{`${week.answered}: ${answered}. ${week.brought}: ${brought}.`}</Hidden>
              </li>
            ))}
          </ol>
          <p aria-hidden="true" className="n-av-keys">
            <span className="n-av-key"><i className="n-av-swatch n-av-answered" />{week.answered}</span>
            <span className="n-av-key"><i className="n-av-swatch n-av-brought" />{week.brought}</span>
          </p>
        </div>
      </div>
      <figcaption>{week.note}</figcaption>
    </figure>
  )
}
