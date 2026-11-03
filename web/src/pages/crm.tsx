import { Demo, type DemoSpec } from '../demos'
import { contactUrl } from '../home/content'
import { Button } from '../home/ui'
import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'

// The Clients side of Nessie as one page: the CRM, the channels a customer
// can use, the shared mailboxes, support from your own documents, every
// language, newsletters, and social media through a browser the agent drives.
// Each `id` is linked from the industry pages' "What this stands on" chips.

export const CrmPage = () => {
  const copy = useCopy('crm')
  return (
    <>
      <p>{copy.intro}</p>

      <h2 id="crm">{copy.crm.title}</h2>
      <p>{copy.crm.text}</p>

      <h2 id="phone">{copy.phone.title}</h2>
      <p>{copy.phone.text}</p>
      <div className="n-prose-demo">
        <Demo index={0} spec={{ kind: 'broadcast', ...copy.phone.demo } as DemoSpec} />
      </div>

      <h2 id="mailboxes">{copy.mailboxes.title}</h2>
      <p><Rich text={copy.mailboxes.text} /></p>

      <h2 id="support">{copy.support.title}</h2>
      <p>{copy.support.text}</p>
      <div className="n-prose-demo">
        <Demo index={1} spec={{ kind: 'mail', to: 'support@harbouroutfitters.example', ...copy.support.demo }} />
      </div>

      <h2 id="translation">{copy.translation.title}</h2>
      <p>{copy.translation.text}</p>

      <h2 id="newsletter">{copy.newsletter.title}</h2>
      <p>{copy.newsletter.text}</p>

      <h2 id="social">{copy.social.title}</h2>
      <p><Rich tags={linkTags({ browsers: '/browsers' })} text={copy.social.text} /></p>
      <div className="n-prose-demo">
        <Demo index={2} spec={{ kind: 'social', ...copy.social.demo }} />
      </div>

      <h2 id="people">{copy.people.title}</h2>
      <p>{copy.people.text}</p>
      <p>
        <Rich
          tags={linkTags({
            escapeRoom: '/industries/escape-rooms',
            hotel: '/industries/hotels',
            restaurant: '/industries/restaurants',
            sales: '/sales',
            shop: '/industries/shops',
          })}
          text={copy.people.see}
        />
      </p>
      <p><Button href={contactUrl}>{copy.people.cta}</Button></p>
    </>
  )
}
