import { faArrowRight } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { LocalLink } from '../i18n/paths'
import { useSuiteCopy } from './content'

/**
 * The five areas, straight under the hero: what Nessie does for sales,
 * development, marketing, communication and support. Each card says what the
 * area gets a business, opens the page the area leads with and names the
 * pages behind it. The header's Solutions menu draws the same list.
 */
export function Suite() {
  const suiteBand = useSuiteCopy()
  return (
    <section className="n-section n-suite-band" id="suite">
      <div className="n-container">
        <p className="n-kicker">{suiteBand.kicker}</p>
        <h2 className="n-h2">{suiteBand.title}</h2>
        <p className="n-lede">{suiteBand.text}</p>
        <div className="n-areas-grid">
          {suiteBand.cards.map((card) => (
            <article className="n-area-card" key={card.key}>
              <span className="n-assistant-icon"><FontAwesomeIcon icon={card.icon} /></span>
              <h3>{card.label}</h3>
              <strong>{card.title}</strong>
              <p>{card.text}</p>
              <ul className="n-area-links">
                <li>
                  <LocalLink className="n-area-lead" to={card.href}>
                    {card.lead} <FontAwesomeIcon icon={faArrowRight} />
                  </LocalLink>
                </li>
                {card.links.map((link) => (
                  <li key={link.key}><LocalLink to={link.href}>{link.label}</LocalLink></li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </div>
    </section>
  )
}
