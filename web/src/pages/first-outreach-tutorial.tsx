import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSections } from './guide-section'

// /docs/first-outreach: send one email to a contact list. Paste the contacts,
// write an outreach batch, review it, send it and read what happened.

const tags = linkTags({
  channel: '/docs/customer-channels#shared-email',
  crm: '/docs/crm#before-you-start',
  email: '/docs/email-addresses#add-a-team-address',
  follow: '/docs/outreach#follow-a-batch',
  inbox: '/docs/clients#answer-a-conversation',
  newsletter: '/docs/first-newsletter',
  outbox: '/docs/outreach#outbox',
  share: '/docs/customer-channels#share-with-team',
  templates: '/docs/outreach#templates',
})

export const FirstOutreachTutorialPage = () => {
  const copy = useCopy('firstOutreachTutorial')
  return (
    <GuideSections
      copy={copy}
      sections={[
        { id: 'what-you-will-do', key: 'goal' },
        { id: 'add-the-contacts', key: 'contacts' },
        { id: 'write-the-message', key: 'write' },
        { id: 'review-and-send', key: 'send' },
        { id: 'check-it-worked', key: 'check' },
        { id: 'what-next', key: 'next' },
      ]}
      tags={tags}
    />
  )
}
