import type { ReactNode } from 'react'

import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSection } from './guide-section'

const tags = {
  ...linkTags({
    crm: '/docs/crm',
    email: '/docs/email-addresses',
    newsletters: '/docs/newsletters#signup-forms',
  }),
  dbip: (children: ReactNode) => <a href="https://db-ip.com">{children}</a>,
}

export const ContactFormsGuidePage = () => {
  const copy = useCopy('contactFormsGuide')
  return (
    <>
      <GuideSection copy={copy.purpose} id="what-it-is-for" tags={tags} />
      <GuideSection copy={copy.where} id="where-to-find-it" tags={tags} />
      <GuideSection copy={copy.before} id="before-you-start" tags={tags} />
      <GuideSection copy={copy.build} id="build-a-form" tags={tags} />
      <GuideSection copy={copy.fields} id="choose-the-fields" tags={tags} />
      <GuideSection copy={copy.consent} id="marketing-consent" tags={tags} />
      <GuideSection copy={copy.install} id="add-to-your-website" tags={tags} />
      <GuideSection copy={copy.visitor} id="what-the-visitor-sees" tags={tags} />
      <GuideSection copy={copy.messages} id="read-the-messages" tags={tags} />
      <GuideSection copy={copy.location} id="record-locations" tags={tags} />
      <GuideSection copy={copy.words} id="what-the-words-mean" tags={tags} />
      <GuideSection copy={copy.good} id="good-to-know" tags={tags} />
    </>
  )
}
