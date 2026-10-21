import { Link } from 'react-router-dom'
import { faArrowRight, faCheck, faKey, faServer } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { pricing, contactUrl } from './content'
import { Button } from './ui'

export function Pricing() {
  const { plan, selfHost, byo } = pricing
  return (
    <section className="n-section n-pricing" id="pricing">
      <div className="n-container">
        <div className="n-pricing-head">
          <p className="n-kicker">{pricing.kicker}</p>
          <h2 className="n-h2">{pricing.title}</h2>
          <p className="n-lede">{pricing.text}</p>
        </div>
        <div className="n-pricing-grid">
          <article className="n-price-card">
            <h3>{plan.name}</h3>
            <div className="n-price">
              <strong>{plan.price.amount}</strong>
              <span>{plan.price.unit}</span>
            </div>
            <p className="n-price-storage">
              + <strong>{plan.storage.amount}</strong> {plan.storage.unit}
            </p>
            <p className="n-price-note">{plan.usageNote}</p>
            <ul className="n-price-features">
              {plan.features.map((feature) => (
                <li key={feature}>
                  <FontAwesomeIcon className="n-price-check" icon={faCheck} />
                  {feature}
                </li>
              ))}
            </ul>
            <Button href={contactUrl}>{plan.cta}</Button>
          </article>
          <aside className="n-price-self">
            <span className="n-assistant-icon">
              <FontAwesomeIcon icon={faServer} />
            </span>
            <h3>{selfHost.title}</h3>
            <p>{selfHost.text}</p>
            <Link className="n-text-link" to={selfHost.cta.href}>
              {selfHost.cta.label} <FontAwesomeIcon icon={faArrowRight} />
            </Link>
          </aside>
          <article className="n-byo">
            <span className="n-byo-icon">
              <FontAwesomeIcon icon={faKey} />
            </span>
            <div className="n-byo-copy">
              <h3>{byo.title}</h3>
              <p>{byo.text}</p>
              <ul className="n-byo-providers">
                {byo.providers.map((provider) => (
                  <li key={provider}>{provider}</li>
                ))}
                <li className="n-byo-more">{byo.more}</li>
              </ul>
            </div>
          </article>
        </div>
        <p>
          Need an agent inside your web product? <Link className="n-text-link" to="/site-agents">
            See Site Agent Toolbox <FontAwesomeIcon icon={faArrowRight} />
          </Link>
        </p>
      </div>
    </section>
  )
}
