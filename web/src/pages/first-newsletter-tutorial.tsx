import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSections } from './guide-section'

// /docs/first-newsletter: send a first newsletter. The sender, a signup form
// the writer joins, a campaign from a design, a test, the send and its report.

const tags = linkTags({
  builder: '/docs/newsletters#builder-blocks',
  contact: '/docs/contact-forms#build-a-form',
  crm: '/docs/crm#before-you-start',
  mailbox: '/docs/email-addresses#add-a-team-address',
  signups: '/docs/newsletters#signup-forms',
  site: '/docs/newsletters#signup-forms',
  workflow: '/docs/first-workflow',
})

export const FirstNewsletterTutorialPage = () => {
  const copy = useCopy('firstNewsletterTutorial')
  return (
    <GuideSections
      copy={copy}
      sections={[
        { id: 'what-you-will-do', key: 'goal' },
        { id: 'set-up-the-sender', key: 'sender' },
        { id: 'make-a-signup-form', key: 'signup' },
        { id: 'design-the-email', key: 'design' },
        { id: 'test-send-and-read-results', key: 'send' },
        { id: 'check-it-worked', key: 'check' },
        { id: 'what-next', key: 'next' },
      ]}
      tags={tags}
    />
  )
}
