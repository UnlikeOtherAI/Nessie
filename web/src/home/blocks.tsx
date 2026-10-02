import { faArrowLeft, faArrowRight } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useRef } from 'react'
import { AiDemo } from './ai-demos'
import { Streaks } from './streaks'
import { aiBand, docsUrl, whatsNew } from './content'

export function AiBand() {
  return (
    <section className="n-ai">
      <Streaks />
      <div className="n-container">
        <h2 className="n-h2">{aiBand.title}</h2>
        <p className="n-lede">{aiBand.text}</p>
        <div className="n-ai-grid">
          {aiBand.cards.map((card, i) => (
            <article className="n-ai-card" key={card.title}>
              <AiDemo id={card.demo} index={i} />
              <h3>{card.title}</h3>
              <p>{card.text}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  )
}

export function WhatsNew() {
  const track = useRef<HTMLDivElement>(null)
  const scroll = (direction: number) => track.current?.scrollBy({ left: direction * 376, behavior: 'smooth' })
  return (
    <section className="n-section">
      <div className="n-container">
        <div className="n-row-head">
          <h2 className="n-h2">{whatsNew.title}</h2>
          <div className="n-row-head-actions">
            <a className="n-text-link" href={docsUrl}>
              {whatsNew.link} <FontAwesomeIcon icon={faArrowRight} />
            </a>
            <button aria-label="Previous" className="n-round-btn" onClick={() => scroll(-1)} type="button">
              <FontAwesomeIcon icon={faArrowLeft} />
            </button>
            <button aria-label="Next" className="n-round-btn" onClick={() => scroll(1)} type="button">
              <FontAwesomeIcon icon={faArrowRight} />
            </button>
          </div>
        </div>
        <div className="n-track" ref={track}>
          {whatsNew.items.map((item) => (
            <article className="n-promo" key={item.title}>
              <div className="n-art">
                <FontAwesomeIcon icon={item.icon} />
              </div>
              <span className="n-kicker">{item.tag}</span>
              <h3>{item.title}</h3>
              <p>{item.text}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  )
}
