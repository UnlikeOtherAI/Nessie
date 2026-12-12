import { contactUrl } from '../home/content'
import { Button } from '../home/ui'
import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'
import { CrmRecord } from './area-visuals/crm-record'
import { DocFigure, DocVideo } from './doc-media'

// The Clients side of Nessie as one article: the shared inbox, the CRM, the
// channels a customer can use, shared mailboxes, support from your own
// documents, every language, newsletters and outreach, and social media
// through a browser. It sells and shows: each section says what a team gets,
// and links to the guide that walks through it (skills/product-docs/SKILL.md
// §4). Each `id` is linked from the homepage and the industry pages' "What
// this stands on" chips, so they stay as they are.

const media = (name: string) => `/media/crm/${name}.webp`

const guides = linkTags({
  channels: '/docs/customer-channels',
  crm: '/docs/crm',
  newsletters: '/docs/newsletters',
  outreach: '/docs/outreach',
})

const guide = (to: string) => linkTags({ guide: to })

export const CrmPage = () => {
  const copy = useCopy('crm')
  return (
    <>
      <p className="n-prose-fork">
        <Rich tags={linkTags({ marketing: '/marketing', support: '/support' })} text={copy.area} />
      </p>
      <p>{copy.intro}</p>
      <DocVideo
        caption={copy.video.caption}
        height={1080}
        label={copy.video.label}
        poster="/media/crm/outbox-demo.webp"
        src="/media/crm/outbox-demo.mp4"
        width={1920}
      />

      <h2 id="people">{copy.people.title}</h2>
      <p><Rich text={copy.people.text} /></p>
      <DocFigure
        alt={copy.people.figure.alt}
        caption={copy.people.figure.caption}
        height={800}
        narrow={{ height: 1688, src: media('inbox-conversation-phone'), width: 780 }}
        src={media('inbox-conversation')}
        width={1280}
      />
      <p><Rich tags={guide('/docs/clients')} text={copy.people.guide} /></p>

      <h2 id="crm">{copy.crm.title}</h2>
      <p>{copy.crm.text}</p>
      <CrmRecord />
      <p><Rich tags={guide('/docs/crm')} text={copy.crm.guide} /></p>

      <h2 id="phone">{copy.phone.title}</h2>
      <p>{copy.phone.text}</p>
      <DocFigure
        alt={copy.phone.figure.alt}
        caption={copy.phone.figure.caption}
        height={800}
        src={media('website-chat')}
        width={1280}
      />
      <p><Rich tags={guide('/docs/customer-channels')} text={copy.phone.guide} /></p>

      <h2 id="mailboxes">{copy.mailboxes.title}</h2>
      <p><Rich text={copy.mailboxes.text} /></p>

      <h2 id="support">{copy.support.title}</h2>
      <p>{copy.support.text}</p>

      <h2 id="translation">{copy.translation.title}</h2>
      <p><Rich text={copy.translation.text} /></p>

      <h2 id="newsletter">{copy.newsletter.title}</h2>
      <p>{copy.newsletter.text}</p>
      <DocFigure
        alt={copy.newsletter.figure.alt}
        caption={copy.newsletter.figure.caption}
        height={1000}
        src={media('outreach-review')}
        width={1000}
      />
      <p><Rich tags={guides} text={copy.newsletter.guide} /></p>

      <h2 id="social">{copy.social.title}</h2>
      <p><Rich tags={linkTags({ browsers: '/browsers' })} text={copy.social.text} /></p>

      <h2 id="get-started">{copy.start.title}</h2>
      <ol>
        {copy.start.steps.map((step) => <li key={step}><Rich tags={guides} text={step} /></li>)}
      </ol>

      <p>
        <Rich
          tags={linkTags({
            escapeRoom: '/industries/escape-rooms',
            hotel: '/industries/hotels',
            restaurant: '/industries/restaurants',
            sales: '/sales',
            shop: '/industries/shops',
          })}
          text={copy.close.see}
        />
      </p>
      <p><Button href={contactUrl}>{copy.close.cta}</Button></p>
    </>
  )
}
