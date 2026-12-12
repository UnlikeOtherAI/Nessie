import { faArrowRight } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import type { ComponentType } from 'react'
import { Demo } from '../demos'
import { contactUrl } from '../home/content'
import { Streaks } from '../home/streaks'
import { Button } from '../home/ui'
import { Wave } from '../home/wave'
import { WorkLine } from '../home/work-line'
import { fill, useCopy } from '../i18n/catalog'
import { LocalLink } from '../i18n/paths'
import { useIndustry } from './copy'
import { IndustryGrid } from './grid'
import { industryIcon, suiteHref, type IndustryStructure } from './index'

// Every industry page, rendered from its data: the icon and the promise, the
// situation, the day's lines of work, what the agents do next on their own,
// who decides what, the parts of the suite it stands on, and the way to the
// other industries. The words are the industry's; the page is this one.

export function UseCasePage({ structure }: { structure: IndustryStructure }) {
  const industry = useIndustry(structure)
  const copy = useCopy('industries').page
  const { home: { other }, suite: chips } = useCopy('industryIndex')
  return (
    <>
      <section className="n-case-head">
        <img alt="" className="n-case-icon" height={120} src={industryIcon(industry)} width={120} />
        <p className="n-kicker">{fill(copy.kicker, { label: industry.label })}</p>
        <h1>{industry.title}</h1>
        <p className="n-lede">{industry.summary}</p>
        <div className="n-actions">
          <Button href={contactUrl}>{copy.cta}</Button>
        </div>
      </section>

      <section className="n-section n-case-intro">
        <div className="n-container n-case-prose">
          <p className="n-kicker">{copy.intro}</p>
          {industry.intro.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
        </div>
      </section>

      <WorkLine id="day" kicker={copy.day} lines={industry.lines} tabsLabel={copy.tabs} />

      <section className="n-ai">
        <Streaks />
        <div className="n-container">
          <p className="n-kicker">{copy.next.kicker}</p>
          <h2 className="n-h2">{copy.next.title}</h2>
          <p className="n-lede">{copy.next.text}</p>
          <div className="n-ai-grid">
            {industry.next.map((step, i) => (
              <article className="n-ai-card" key={step.title}>
                <Demo index={i} spec={step.demo} />
                <h3>{step.title}</h3>
                <p>{step.text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>
      <Wave bottom="#fff" top="var(--n-ink)" />

      <section className="n-section n-together" id="together">
        <div className="n-container">
          <p className="n-kicker">{copy.together.kicker}</p>
          <h2 className="n-h2">{industry.together.title}</h2>
          <p className="n-lede">{industry.together.text}</p>
          <ul className="n-together-points">
            {industry.together.points.map((point) => <li key={point}>{point}</li>)}
          </ul>
          <p className="n-together-note">{copy.together.text}</p>
        </div>
      </section>

      <section className="n-section n-section-tight n-suite">
        <div className="n-container">
          <h2>{copy.suite.title}</h2>
          <p>{copy.suite.text}</p>
          <div className="n-suite-chips">
            {industry.suite.map((key) => (
              <LocalLink className="n-suite-chip" key={key} to={suiteHref[key]}>
                {chips[key]} <FontAwesomeIcon icon={faArrowRight} />
              </LocalLink>
            ))}
          </div>
        </div>
      </section>

      <section className="n-section n-ind">
        <div className="n-container">
          <h2 className="n-h2">{other}</h2>
          <IndustryGrid except={industry.id} />
        </div>
      </section>
    </>
  )
}

/** The page component the registry mounts for one industry. */
export const industryComponent = (structure: IndustryStructure): ComponentType => {
  const Page = () => <UseCasePage structure={structure} />
  Page.displayName = `IndustryPage(${structure.id})`
  return Page
}
