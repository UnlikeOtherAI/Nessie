import { contactUrl } from '../home/content'
import { Button } from '../home/ui'
import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'
import { LocalAiRoutes } from './area-visuals/local-ai-routes'
import { GuideFigure } from './guide-section'
import { localModelsMedia } from './local-models-media'

// /local-ai: why and how an agent can use AI from a computer of yours — your
// own Codex or Claude Code plan, which still runs in the provider's cloud, or
// a model you host. The two are kept apart because they send the agent's
// words to different places. The how-to is /docs/local-models.

const tags = linkTags({ guide: '/docs/local-models', setup: '/docs/executor-setup' })

export const LocalAiPage = () => {
  const copy = useCopy('localAi')
  return (
    <>
      {copy.intro.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}

      <h2 id="two-ways">{copy.ways.title}</h2>
      <ul>{copy.ways.items.map((item) => <li key={item}><Rich text={item} /></li>)}</ul>
      <LocalAiRoutes />
      <p>{copy.ways.after}</p>
      <GuideFigure copy={copy.ways.figure} picture={localModelsMedia.aiTab} />

      <h2 id="how-it-works">{copy.how.title}</h2>
      <p>{copy.how.text}</p>
      <ul>{copy.how.items.map((item) => <li key={item}>{item}</li>)}</ul>

      <h2 id="set-it-up">{copy.setup.title}</h2>
      <ol>{copy.setup.steps.map((step) => <li key={step}><Rich text={step} /></li>)}</ol>
      <GuideFigure copy={copy.setup.figure} picture={localModelsMedia.server} />

      <h2 id="who-decides">{copy.control.title}</h2>
      <ul>{copy.control.items.map((item) => <li key={item}>{item}</li>)}</ul>

      <h2 id="next">{copy.see.title}</h2>
      <p><Rich tags={tags} text={copy.see.text} /></p>
      <p><Button href={contactUrl}>{copy.see.cta}</Button></p>
    </>
  )
}
