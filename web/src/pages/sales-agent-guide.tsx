import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideFigure, GuideSection, type GuidePicture } from './guide-section'

// /docs/sales-agent: one job end to end — a shared agent that researches a
// list of companies from Docs, keeps what it finds in the CRM and prepares a
// message per company in the Outbox for a person to send. Each permission it
// needs is its own step, because none implies another. The detail of each
// screen stays on its own guide (agents, CRM, channels, outreach) and is
// linked, not repeated. Labels in bold are the admin's own en-GB labels.

const tags = linkTags({
  agents: '/docs/agents#model',
  browsers: '/docs/browsers',
  channels: '/docs/customer-channels',
  crm: '/docs/crm',
  followUp: '/docs/outreach#prepare-a-follow-up',
  hire: '/docs/agents#hire',
  localModels: '/docs/local-models',
  memories: '/docs/agents#memories',
  outreach: '/docs/outreach',
  spreadsheets: '/docs/spreadsheets',
})

/** The pictures this guide shares with the Clients guides: the same screens, captured once. */
const crmShot = (name: string): GuidePicture => ({ height: 800, src: `/media/crm/${name}.webp`, width: 1280 })

const agentLinks = linkTags({ agents: '/docs/agents' })

export const SalesAgentGuidePage = () => {
  const copy = useCopy('salesAgentGuide')
  return (
    <>
      <GuideSection copy={copy.purpose} id="what-it-is-for" tags={tags} />
      <GuideSection copy={copy.pieces} id="the-pieces" tags={tags} />
      <GuideSection copy={copy.where} id="where-to-find-it" tags={tags} />
      <GuideSection copy={copy.before} id="before-you-start" tags={tags} />
      <GuideSection copy={copy.hire} id="hire-the-sales-director" tags={tags} />
      <GuideSection copy={copy.create} id="create-the-agent" tags={agentLinks} />
      <GuideSection copy={copy.source} id="give-it-the-list" tags={tags} />
      <GuideSection copy={copy.research} id="research-tools" tags={tags} />
      <GuideSection copy={copy.crm} id="crm-records" tags={tags} />
      <GuideSection copy={copy.channel} id="channel-and-outbox" tags={tags}>
        <GuideFigure copy={copy.channel.figure} picture={crmShot('channel-agents')} />
      </GuideSection>
      <GuideSection copy={copy.brief} id="give-it-the-job" tags={tags}>
        <blockquote><p>{copy.brief.example}</p></blockquote>
      </GuideSection>
      <GuideSection copy={copy.run} id="while-it-works" tags={tags} />
      <GuideSection copy={copy.review} id="review" tags={tags}>
        <GuideFigure copy={copy.review.figure} picture={crmShot('outbox')} />
      </GuideSection>
      <GuideSection copy={copy.recovery} id="when-the-agent-cannot-finish" tags={tags} />
      <GuideSection copy={copy.learn} id="keep-the-lesson" tags={tags} />
      <GuideSection copy={copy.scale} id="scale-up" tags={tags} />
      <GuideSection copy={copy.quality} id="good-research" tags={tags} />
      <GuideSection copy={copy.words} id="what-the-words-mean" tags={tags} />
      <GuideSection copy={copy.good} id="good-to-know" tags={tags} />
    </>
  )
}
