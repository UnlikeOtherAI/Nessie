// The team's cloud browser and a browser on a computer of yours, side by
// side, with the kinds of website each one reaches — the choice /browsers'
// "A real browser, in the cloud or on your computer" describes. The cloud
// browser cannot reach a system on your own network or a website that only
// trusts your office's address; that is what the computer's browser is for.
import { faCheck, faXmark } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'

import { useCopy } from '../../i18n/catalog'
import { Hidden } from './parts'

const sites = ['public', 'network', 'address'] as const

const browsers: { key: 'cloud' | 'computer'; reaches: readonly string[] }[] = [
  { key: 'cloud', reaches: ['public'] },
  { key: 'computer', reaches: sites },
]

export const BrowserReach = () => {
  const { reach } = useCopy('browsers')
  return (
    <figure aria-label={reach.label} className="n-av n-av-pair n-av-reach">
      {browsers.map(({ key, reaches }) => (
        <div className={`n-av-panel n-av-reach-${key}`} key={key}>
          <p className="n-av-heading">{reach[key].title}</p>
          <p className="n-av-text">{reach[key].text}</p>
          <ul className="n-av-checks">
            {sites.map((site) => {
              const yes = reaches.includes(site)
              return (
                <li className={yes ? 'n-av-yes' : 'n-av-no'} key={site}>
                  <FontAwesomeIcon aria-hidden="true" icon={yes ? faCheck : faXmark} />
                  <Hidden>{yes ? reach.yes : reach.no}: </Hidden>
                  {reach.sites[site]}
                </li>
              )
            })}
          </ul>
        </div>
      ))}
    </figure>
  )
}
