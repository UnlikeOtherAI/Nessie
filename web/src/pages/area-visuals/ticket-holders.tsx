// Who holds the tickets on one example board: each column's tickets split
// between people and agents. Agents' tickets gather in Review, because an
// agent moves its card there for a person to check (/project-management's
// "Hand a ticket to an agent"). An example, and its note says so.
import type { CSSProperties } from 'react'

import { useCopy } from '../../i18n/catalog'
import { Hidden } from './parts'

/** To do, In progress, Review, Done: [held by people, held by agents]. */
const board: [number, number][] = [[5, 3], [3, 4], [1, 4], [6, 7]]
const fullest = Math.max(...board.map(([people, agents]) => people + agents))

export const TicketHolders = () => {
  const { holders } = useCopy('projectManagement')
  return (
    <figure className="n-av n-av-holders">
      <p className="n-av-title">{holders.title}</p>
      <ul className="n-av-hrows">
        {board.map(([people, agents], i) => (
          <li className="n-av-hrow" key={holders.columns[i]}>
            <span className="n-av-hrow-name">{holders.columns[i]}</span>
            <span className="n-av-hrow-track">
              <span
                aria-hidden="true"
                className="n-av-hrow-bar"
                style={{ '--n-av-share': `${((people + agents) / fullest) * 100}%` } as CSSProperties}
              >
                <i className="n-av-people" style={{ flexGrow: people }}>{people}</i>
                <i className="n-av-agents" style={{ flexGrow: agents }}>{agents}</i>
              </span>
              <Hidden>{`${holders.people}: ${people}. ${holders.agents}: ${agents}.`}</Hidden>
            </span>
          </li>
        ))}
      </ul>
      <p aria-hidden="true" className="n-av-keys">
        <span className="n-av-key"><i className="n-av-swatch n-av-people" />{holders.people}</span>
        <span className="n-av-key"><i className="n-av-swatch n-av-agents" />{holders.agents}</span>
      </p>
      <figcaption>{holders.note}</figcaption>
    </figure>
  )
}
