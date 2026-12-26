import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSections } from './guide-section'

// /docs/first-customer: answer customers from one inbox. A website chat,
// Nessie's Support agent answering from a space, then a person taking over.

const tags = linkTags({
  crm: '/docs/crm#person-record',
  inbox: '/docs/clients#answer-a-conversation',
  outreach: '/docs/first-outreach',
  publish: '/docs/documents#write-and-publish',
  services: '/docs/customer-channels#who-answers',
  space: '/docs/documents#create-a-space',
  website: '/docs/customer-channels#website-chat',
})

export const FirstCustomerTutorialPage = () => {
  const copy = useCopy('firstCustomerTutorial')
  return (
    <GuideSections
      copy={copy}
      sections={[
        { id: 'what-you-will-do', key: 'goal' },
        { id: 'create-the-chat', key: 'create' },
        { id: 'let-an-agent-answer', key: 'agent' },
        { id: 'put-it-on-your-website', key: 'install' },
        { id: 'answer-it-yourself', key: 'answer' },
        { id: 'check-it-worked', key: 'check' },
        { id: 'what-next', key: 'next' },
      ]}
      tags={tags}
    />
  )
}
