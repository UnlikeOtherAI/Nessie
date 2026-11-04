import { faAndroid } from '@fortawesome/free-brands-svg-icons'
import { faPlay } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  androidDownloadUrl,
  footerColumns,
  legalLinks,
  contactUrl,
  stories,
} from './content'
import { fill, useCopy } from '../i18n/catalog'
import { LocalLink } from '../i18n/paths'
import { Button, openCookieEvent } from './ui'

export function Stories() {
  return (
    <section className="n-section n-placeholder">
      <div className="n-container">
        <h2 className="n-h2 n-center">{stories.title}</h2>
        <div className="n-story-grid">
          {stories.cards.map((card) => (
            <article className="n-story n-placeholder" key={card.title}>
              <span className="n-story-play">
                <FontAwesomeIcon icon={faPlay} />
              </span>
              <h3>{card.title}</h3>
              <p>{card.text}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  )
}

export function StatsBand() {
  const statsBand = useCopy('home').statsBand
  return (
    <section className="n-stats">
      <div className="n-container">
        <h2 className="n-h2">{statsBand.title}</h2>
        <div className="n-stats-grid">
          {statsBand.stats.map((stat) => (
            <div className="n-big-stat" key={stat.label}>
              <strong>{stat.value}</strong>
              <span>{stat.label}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}

export function FinalCta() {
  const finalCta = useCopy('home').finalCta
  return (
    <section className="n-final" id="final">
      <h2 className="n-h2">{finalCta.title}</h2>
      <div className="n-actions">
        <Button href={contactUrl} light>{finalCta.request}</Button>
        <Button ghost href={androidDownloadUrl} icon={faAndroid} light>{finalCta.android}</Button>
      </div>
    </section>
  )
}

export function Footer() {
  const copy = useCopy('common').footer
  return (
    <footer className="n-footer">
      <div className="n-container">
        <div className="n-footer-grid">
          <LocalLink className="n-brand" to="/">
            <img alt="" src="/nessie-mark.svg" />
            nessie
          </LocalLink>
          {footerColumns.map((column) => {
            const labels: Record<string, string> = copy[column.key]
            return (
              <div key={column.key}>
                <h4>{labels.title}</h4>
                <ul>
                  {column.links.map((link) => (
                    <li key={link.key}>
                      <LocalLink newTab to={link.href}>{labels[link.key]}</LocalLink>
                    </li>
                  ))}
                </ul>
              </div>
            )
          })}
        </div>
        <div className="n-footer-legal">
          <span>{fill(copy.copyright, { year: new Date().getFullYear() })}</span>
          <div>
            {legalLinks.map((link) => (
              <LocalLink key={link.key} to={link.href}>
                {copy[link.key]}
              </LocalLink>
            ))}
            <button onClick={() => window.dispatchEvent(new Event(openCookieEvent))} type="button">
              {copy.cookiePreferences}
            </button>
          </div>
        </div>
      </div>
    </footer>
  )
}
