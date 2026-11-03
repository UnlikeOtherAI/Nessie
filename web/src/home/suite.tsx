import { faArrowRight } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { Link } from 'react-router-dom'
import { suiteBand } from './content'

/**
 * "One place for the whole business": the parts of the suite, each a card
 * that opens the page explaining it. The homepage names them once, here;
 * the industry pages point at the same pages from their chips.
 */
export function Suite() {
  return (
    <section className="n-section n-suite-band" id="suite">
      <div className="n-container">
        <p className="n-kicker">{suiteBand.kicker}</p>
        <h2 className="n-h2">{suiteBand.title}</h2>
        <p className="n-lede">{suiteBand.text}</p>
        <div className="n-suite-grid">
          {suiteBand.cards.map((card) => (
            <Link className="n-suite-card" key={card.title} to={card.href}>
              <span className="n-assistant-icon"><FontAwesomeIcon icon={card.icon} /></span>
              <strong>{card.title}</strong>
              <span>{card.text}</span>
              <em>{card.cta} <FontAwesomeIcon icon={faArrowRight} /></em>
            </Link>
          ))}
        </div>
      </div>
    </section>
  )
}
