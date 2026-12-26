import { useCopy } from '../i18n/catalog'
import { emailTag, linkTags } from '../i18n/link-tags'
import { GuideSection } from './guide-section'

const tags = {
  ...linkTags({ billing: '/docs/billing', channels: '/docs/customer-channels#mobile-number' }),
  ...emailTag('support@nessie.works'),
}

export const PhoneNumbersGuidePage = () => {
  const copy = useCopy('phoneNumbersGuide')
  return (
    <>
      <GuideSection copy={copy.purpose} id="what-it-is-for" tags={tags} />
      <GuideSection copy={copy.where} id="where-to-find-it" tags={tags} />
      <GuideSection copy={copy.before} id="before-you-start" tags={tags} />
      <GuideSection copy={copy.add} id="add-a-number" tags={tags} />
      <GuideSection copy={copy.status} id="follow-your-application" tags={tags} />
      <GuideSection copy={copy.identity} id="verify-the-representatives-identity" tags={tags} />
      <GuideSection copy={copy.team} id="set-up-messaging" tags={tags} />
      <GuideSection copy={copy.owner} id="whose-number" tags={tags} />
      <GuideSection copy={copy.answering} id="who-answers" tags={tags} />
      <GuideSection copy={copy.countries} id="which-countries" tags={tags} />
      <GuideSection copy={copy.calls} id="calls" tags={tags} />
      <GuideSection copy={copy.usage} id="call-usage-and-credit" tags={tags} />
      <GuideSection copy={copy.manage} id="pause-or-release" tags={tags} />
      <GuideSection copy={copy.good} id="good-to-know" tags={tags} />
    </>
  )
}
