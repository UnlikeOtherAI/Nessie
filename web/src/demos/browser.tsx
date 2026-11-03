import { faCheck, faGlobe, faLock } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { Frame, on, useDemoStep, type DemoProps } from './core'

// The agent's own browser on a website that has no connector: the address it
// is on, the sign-in the team saved for it, and the clicks it makes one after
// another, as a person would.

export type BrowserCopy = {
  kind: 'browser'
  /** The site's address, shown in the address bar. */
  site: string
  /** Whose saved sign-in it uses, e.g. "Team sign-in". */
  session: string
  /** Three things it does on the site, in order. */
  steps: [string, string, string]
  chip: string
}

/** A browser of its own, signed in once by a person, doing a job step by step. */
export function BrowserDemo({ copy, delay }: DemoProps & { copy: BrowserCopy }) {
  const { ref, step } = useDemoStep(6, delay)
  return (
    <Frame demoRef={ref} step={step} tone="green">
      <div className="n-demo-panel n-demo-browser">
        <div className="n-demo-head">
          <FontAwesomeIcon icon={faGlobe} /> <span className="n-demo-url">{copy.site}</span>
          <em><FontAwesomeIcon icon={faLock} /> {copy.session}</em>
        </div>
        {copy.steps.map((item, i) => (
          <div className={on(step > i, 'n-demo-fold')} key={item}>
            <div className="n-demo-task n-demo-on">
              <span className="n-demo-check"><FontAwesomeIcon icon={faCheck} /></span>
              {item}
            </div>
          </div>
        ))}
      </div>
      <div className={on(step >= 4, 'n-demo-chip')}>
        <FontAwesomeIcon icon={faCheck} /> {copy.chip}
      </div>
    </Frame>
  )
}
