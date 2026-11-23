import { contactUrl } from '../home/content'
import { Button } from '../home/ui'
import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'
import { AreaHero } from './area-visuals/area-hero'
import { DevelopmentFlow } from './area-visuals/development-flow'
import { DocFigure } from './doc-media'

// Software development in Nessie: an agent the team calls CTO writes and
// works tickets on the team's own computers, and the owner answers each
// coding session from Dev. The mechanics named here are the ones in
// docs/standards/ticket-work.md, docs/standards/dev-section.md and
// docs/standards/executor-sharing.md. Dev itself is still behind a rollout
// flag (docs/navigation/overview.md#superuser-section-rollout), which the
// page says in its "coming" paragraph rather than presenting as shipped.

const tags = linkTags({ guide: '/docs/development', setup: '/docs/executor-setup' })

export const DevelopmentPage = () => {
  const copy = useCopy('development')
  return (
    <>
      <AreaHero area="development" />
      <p>{copy.intro}</p>

      <DevelopmentFlow />
      <DocFigure
        alt={copy.figure.alt}
        caption={copy.figure.caption}
        height={720}
        src="/media/development/session-approval.webp"
        width={1280}
      />

      <h2 id="plan">{copy.plan.title}</h2>
      <p>{copy.plan.text}</p>

      <h2 id="machines">{copy.machines.title}</h2>
      <p>{copy.machines.text}</p>
      <ol>
        {copy.machines.steps.map((step) => <li key={step}><Rich text={step} /></li>)}
      </ol>

      <h2 id="dev">{copy.dev.title}</h2>
      <p>{copy.dev.text}</p>

      <h2 id="computers">{copy.computers.title}</h2>
      <p>{copy.computers.text}</p>
      <ul>
        {copy.computers.items.map((item) => <li key={item}><Rich text={item} /></li>)}
      </ul>

      <h2 id="today">{copy.today.title}</h2>
      <p><Rich text={copy.today.now} /></p>
      <p><Rich text={copy.today.coming} /></p>

      <h2 id="start">{copy.start.title}</h2>
      <p><Rich tags={tags} text={copy.start.text} /></p>
      <p><Button href={contactUrl}>{copy.start.cta}</Button></p>
    </>
  )
}
