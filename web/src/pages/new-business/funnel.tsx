// The five steps as a funnel: what is left of the market after each one, from
// every buyer in it down to a meeting in a salesperson's diary. Each band is a
// slice of one funnel shape, narrowing from its top edge to its bottom edge;
// the step beside it says what happens there. The last band is the result and
// is drawn in green, as the last step's number was.
import type { CSSProperties } from 'react'

import { useCopy } from '../../i18n/catalog'

/** The funnel's width at each band edge, as a share of its column: top of band 1 … bottom of band 5. */
const edges = [100, 84, 68, 52, 38, 30]

export const Funnel = () => {
  const { steps } = useCopy('newBusiness').how
  return (
    <ol className="n-nb-funnel">
      {steps.map((step, i) => (
        <li className="n-nb-funnel-row" key={step.title}>
          <div
            aria-hidden="true"
            className="n-nb-funnel-band"
            style={{ '--n-nb-top': `${edges[i]}%`, '--n-nb-bottom': `${edges[i + 1]}%` } as CSSProperties}
          >
            <span>{i + 1}</span>
          </div>
          <div className="n-nb-funnel-text">
            <p className="n-nb-stage">{step.stage}</p>
            <h3>{step.title}</h3>
            <p>{step.text}</p>
          </div>
        </li>
      ))}
    </ol>
  )
}
