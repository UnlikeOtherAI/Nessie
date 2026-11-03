import { Link } from 'react-router-dom'
import { industries, industriesHome, industryIcon, industryPath } from './index'

/**
 * The industry cards: icon, title, one line. The homepage shows all of them
 * under "What industry are you in?"; an industry page shows the others at
 * the bottom. One grid, so the two never drift.
 */
export function IndustryGrid({ except }: { except?: string }) {
  return (
    <ul className="n-ind-grid">
      {industries.filter((industry) => industry.id !== except).map((industry) => (
        <li key={industry.id}>
          <Link className="n-ind-card" to={industryPath(industry)}>
            <img alt="" height={56} src={industryIcon(industry)} width={56} />
            <span>
              <strong>{industry.label}</strong>
              <span>{industry.subtitle}</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}

/** The homepage section. */
export function Industries() {
  return (
    <section className="n-section n-ind" id="industries">
      <div className="n-container">
        <p className="n-kicker">{industriesHome.kicker}</p>
        <h2 className="n-h2">{industriesHome.title}</h2>
        <p className="n-lede">{industriesHome.text}</p>
        <IndustryGrid />
      </div>
    </section>
  )
}
