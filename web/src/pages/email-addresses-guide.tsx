import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSection } from './guide-section'

const tags = linkTags({
  channels: '/docs/customer-channels#shared-email',
  inbox: '/docs/inbox',
  share: '/docs/customer-channels#share-with-team',
})

export const EmailAddressesGuidePage = () => {
  const copy = useCopy('emailAddressesGuide')
  return (
    <>
      <GuideSection copy={copy.purpose} id="what-it-is-for" tags={tags} />
      <GuideSection copy={copy.where} id="where-to-find-it" tags={tags} />
      <GuideSection copy={copy.personal} id="connect-your-own-address" tags={tags} />
      <GuideSection copy={copy.team} id="add-a-team-address" tags={tags} />
      <GuideSection copy={copy.share} id="share-an-address" tags={tags} />
      <GuideSection copy={copy.page} id="manage-an-address" tags={tags} />
      <GuideSection copy={copy.signature} id="company-signature" tags={tags} />
      <GuideSection copy={copy.fields} id="signature-fields" tags={tags} />
      <GuideSection copy={copy.library} id="more-signatures" tags={tags} />
      <GuideSection copy={copy.mine} id="your-signature" tags={tags} />
      <GuideSection copy={copy.address} id="signature-on-an-address" tags={tags} />
      <GuideSection copy={copy.good} id="good-to-know" tags={tags} />
    </>
  )
}
