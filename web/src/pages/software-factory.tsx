import type { ReactNode } from 'react'

import { contactUrl } from '../home/content'
import { Button } from '../home/ui'
import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'
import { AreaHero } from './area-visuals/area-hero'
import { DevelopmentFlow } from './area-visuals/development-flow'
import { GuideFigure, GuideSection } from './guide-section'

// /software-factory, the development area's page: what a Software Factory does
// for a development team, then how a project, its tickets, a workflow, agents, models and
// computers make one path from a ticket to a checked release. The mechanics
// are the ones in docs/standards/ticket-work.md, dev-section.md and the
// workflow designer (packages/schemas/src/workflow-v2*); the step-by-step
// version is /docs/software-factory. The labels inside the three drawn
// figures stay in English, so each is followed by a translated, numbered list
// that names the same numbers.

const media = '/media/software-factory'
const tags = linkTags({
  automations: '/docs/agent-automations',
  boards: '/docs/boards',
  computers: '/docs/executors',
  dev: '/docs/dev',
  guide: '/docs/software-factory',
})

const drawing = (name: string, height = 1024) => ({ height, src: `${media}/${name}.webp`, width: 1536 })

const Legend = ({ items }: { items: readonly string[] }): ReactNode => (
  <ol>{items.map((item) => <li key={item}><Rich tags={tags} text={item} /></li>)}</ol>
)

export const SoftwareFactoryPage = () => {
  const copy = useCopy('softwareFactory')
  const { computers, figures, start, tickets, workflow } = copy
  return (
    <>
      <AreaHero area="development" />
      {copy.intro.map((text) => <p key={text}>{text}</p>)}
      <DevelopmentFlow />

      <GuideSection copy={copy.people} id="your-developers" tags={tags} />
      <p><Button href={contactUrl}>{start.cta}</Button></p>

      <GuideSection copy={copy.build} id="how-it-fits" tags={tags}>
        <GuideFigure copy={figures.fit} picture={drawing('how-it-fits')} />
        <Legend items={copy.fitLegend} />
      </GuideSection>

      <GuideSection copy={copy.what} id="who-does-what" tags={tags} />

      <GuideSection copy={copy.project} id="set-up-the-project" tags={tags} />

      <GuideSection copy={tickets} id="write-tickets" tags={tags}>
        <GuideFigure copy={figures.ticket} picture={{ height: 1290, src: `${media}/ticket-evals.webp`, width: 1920 }} />
      </GuideSection>

      <GuideSection copy={{ after: workflow.after, text: workflow.text, title: workflow.title }} id="draw-the-workflow" tags={tags}>
        <GuideFigure copy={figures.loop} picture={drawing('ticket-to-production')} />
        <Legend items={workflow.legend} />
        <GuideFigure copy={figures.designer} picture={{ height: 930, src: `${media}/designer.webp`, width: 1920 }} />
      </GuideSection>

      <GuideSection copy={{ after: computers.after, text: computers.text, title: computers.title }} id="computers-and-models" tags={tags}>
        <GuideFigure copy={figures.control} picture={drawing('computers-and-models', 800)} />
        <Legend items={computers.legend} />
        <GuideFigure copy={figures.models} picture={{ height: 1330, src: `${media}/model-preferences.webp`, width: 1920 }} />
      </GuideSection>

      <GuideSection copy={copy.example} id="one-ticket" tags={tags}>
        <GuideFigure copy={figures.work} picture={{ height: 958, src: '/media/dev/work.webp', width: 1920 }} />
      </GuideSection>

      <GuideSection copy={copy.control} id="where-you-stay-in-control" tags={tags} />
      <GuideSection copy={copy.today} id="today" tags={tags} />

      <h2 id="start">{start.title}</h2>
      <p><Rich tags={tags} text={start.text} /></p>
      <p><Button href={contactUrl}>{start.cta}</Button></p>
    </>
  )
}
