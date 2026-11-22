import { faArrowRight, faDownload, faPlay } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  downloadUrl,
  footerColumns,
  footerFeature,
  legalLinks,
  contactUrl,
  stories,
} from './content'
import { fill, useCopy, useNamespaces } from '../i18n/catalog'
import { LocalLink } from '../i18n/paths'
import { docsCategoryCopy, docsCategoryHref, docsTree } from '../pages/docs-tree'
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
        <Button ghost href={downloadUrl} icon={faDownload} light>{finalCta.download}</Button>
      </div>
    </section>
  )
}

export function Footer() {
  const get = useNamespaces(['common', 'pageMeta'])
  const common = get('common')
  const copy = common.footer
  const feature = common.nav.solutions.items[footerFeature.key]
  // The documentation column is the docs categories, each landing on its
  // section of the docs home; listing every page ran it five times longer
  // than any other column. A new category reaches the footer on its own.
  const docsLinks = docsTree().map(({ category }) => ({
    href: docsCategoryHref(category),
    key: category,
    label: docsCategoryCopy(get, category).label,
  }))
  return (
    <footer className="n-footer">
      <div className="n-container">
        <div className="n-footer-grid">
          <div className="n-footer-lead">
            <LocalLink className="n-brand" to="/">
              <img alt="" src="/nessie-mark.svg" />
              nessie
            </LocalLink>
            <LocalLink className="n-footer-feature" newTab to={footerFeature.href}>
              <strong>
                {feature.label}
                <FontAwesomeIcon icon={faArrowRight} />
              </strong>
              <span>{feature.summary}</span>
            </LocalLink>
          </div>
          {footerColumns.map((column) => {
            const labels: Record<string, string> = copy[column.key]
            const links = column.key === 'documentation'
              ? docsLinks
              : column.links.map((link) => ({ href: link.href, key: link.key, label: labels[link.key] }))
            return (
              <div className={'split' in column ? 'n-footer-split' : undefined} key={column.key}>
                <h4>{labels.title}</h4>
                <ul>
                  {links.map((link) => (
                    <li key={link.key}>
                      <LocalLink newTab to={link.href}>{link.label}</LocalLink>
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
