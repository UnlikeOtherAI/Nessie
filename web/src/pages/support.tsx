import { contactUrl } from '../home/content'
import { Button } from '../home/ui'
import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'
import { AreaHero } from './area-visuals/area-hero'
import { SupportFlow } from './area-visuals/support-flow'
import { GuideFigure } from './guide-section'

// /support: customer support as a buyer meets it — every customer channel in
// the Clients inbox, and an agent that answers from the documents the team
// chose. The fence is real: a website chat run reads only the folders the
// chat names (docs/plans/2026-10-16-website-chat/api.md), email is always a
// draft a person sends, and a person can take any conversation over. /crm is
// the whole Clients side; this page is the support argument. The screenshots
// and their words are the Clients guides'; the flow under the intro is drawn in
// code (area-visuals/support-flow.tsx).

const crmShot = (name: string) => ({ height: 800, src: `/media/crm/${name}.webp`, width: 1280 })

const channels = linkTags({ channels: '/docs/customer-channels' })

export const SupportPage = () => {
  const copy = useCopy('support')
  const crm = useCopy('crm')
  const guideChannels = useCopy('docsChannels')
  return (
    <>
      <AreaHero area="support" />
      <p>{copy.intro}</p>
      <SupportFlow />

      <h2 id="inbox">{copy.inbox.title}</h2>
      <p><Rich text={copy.inbox.text} /></p>
      <GuideFigure
        copy={crm.people.figure}
        picture={{ ...crmShot('inbox-conversation'), narrow: { height: 1688, src: '/media/crm/inbox-conversation-phone.webp', width: 780 } }}
      />
      <p>
        <Rich tags={linkTags({ channels: '/docs/customer-channels', guide: '/docs/clients' })} text={copy.inbox.guide} />
      </p>

      <h2 id="answers">{copy.answers.title}</h2>
      <p>{copy.answers.text}</p>
      <GuideFigure copy={guideChannels.websiteChat.figure} picture={crmShot('website-chat')} />
      <p><Rich tags={linkTags({ documents: '/shared-documents' })} text={copy.answers.after} /></p>

      <h2 id="roles">{copy.roles.title}</h2>
      <p>{copy.roles.text}</p>
      <ul>
        {copy.roles.items.map((item) => <li key={item}><Rich text={item} /></li>)}
      </ul>
      <GuideFigure copy={guideChannels.agents.figure} picture={crmShot('channel-agents')} />
      <p>{copy.roles.after}</p>

      <h2 id="handover">{copy.handover.title}</h2>
      <ul>
        {copy.handover.items.map((item) => <li key={item}><Rich text={item} /></li>)}
      </ul>

      <h2 id="language">{copy.language.title}</h2>
      <p><Rich text={copy.language.text} /></p>

      <h2 id="services">{copy.services.title}</h2>
      <p>{copy.services.text}</p>
      <p><Rich tags={linkTags({ employees: '/employees' })} text={copy.services.link} /></p>

      <h2 id="get-started">{copy.start.title}</h2>
      <ol>
        {copy.start.steps.map((step) => <li key={step}><Rich tags={channels} text={step} /></li>)}
      </ol>
      <p>
        <Rich
          tags={linkTags({
            crm: '/crm',
            hotel: '/industries/hotels',
            restaurant: '/industries/restaurants',
            shop: '/industries/shops',
          })}
          text={copy.start.see}
        />
      </p>
      <p><Button href={contactUrl}>{copy.start.cta}</Button></p>
    </>
  )
}
