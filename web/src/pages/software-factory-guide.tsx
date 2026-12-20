import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideFigure, GuideSection } from './guide-section'

// /docs/software-factory: the whole setup in order — project, repository,
// error tracking, live checks, tickets, the workflow designer, computers and
// models — and then one ticket through it. Each part's own guide holds the
// detail; this page holds the order they go in. The idea and a worked example
// are the article at /software-factory.

const media = '/media/software-factory'
const tags = linkTags({
  article: '/software-factory',
  automations: '/docs/agent-automations',
  boards: '/docs/boards',
  computers: '/docs/executors',
  cto: '/docs/cto-engineering',
  development: '/docs/development',
  models: '/docs/dev#model-preferences',
  projects: '/docs/projects',
  sentry: '/docs/agent-automations#sentry',
  setup: '/docs/executor-setup',
  sources: '/docs/board-sources',
  webhook: '/docs/agent-automations#repository',
})

export const SoftwareFactoryGuidePage = () => {
  const copy = useCopy('softwareFactoryGuide')
  const { figures } = copy
  return (
    <>
      <GuideSection copy={copy.purpose} id="what-it-is-for" tags={tags} />
      <GuideSection copy={copy.where} id="where-to-find-it" tags={tags} />
      <GuideSection copy={copy.before} id="before-you-start" tags={tags} />

      <GuideSection copy={copy.project} id="set-up-the-project" tags={tags} />
      <GuideSection copy={copy.repository} id="connect-the-repository" level={3} tags={tags} />
      <GuideSection copy={copy.errors} id="connect-error-tracking" level={3} tags={tags} />
      <GuideSection copy={copy.live} id="set-up-live-checks" level={3} tags={tags} />

      <GuideSection copy={copy.tickets} id="write-a-ticket" tags={tags} />
      <GuideSection copy={copy.dependencies} id="ticket-dependencies" level={3} tags={tags}>
        <GuideFigure copy={figures.dependencies} picture={{ height: 990, src: `${media}/ticket-dependencies.webp`, width: 1920 }} />
      </GuideSection>

      <GuideSection copy={copy.workflow} id="set-up-the-workflow" tags={tags}>
        <GuideFigure copy={figures.designer} picture={{ height: 990, src: `${media}/designer-step.webp`, width: 1920 }} />
      </GuideSection>
      <GuideSection copy={copy.steps} id="change-the-steps" level={3} tags={tags} />
      <GuideSection copy={copy.done} id="move-the-ticket" level={3} tags={tags} />

      <GuideSection copy={copy.computers} id="choose-the-computers" tags={tags} />
      <GuideSection copy={copy.models} id="choose-the-models" tags={tags} />

      <GuideSection copy={copy.run} id="run-the-first-ticket" tags={tags}>
        <GuideFigure copy={figures.approval} picture={{ height: 930, src: `${media}/approval.webp`, width: 1920 }} />
      </GuideSection>
      <GuideSection copy={copy.stop} id="pause-stop-or-hold" level={3} tags={tags} />

      <GuideSection copy={copy.words} id="what-the-words-mean" tags={tags} />
      <GuideSection copy={copy.good} id="good-to-know" tags={tags} />
    </>
  )
}
