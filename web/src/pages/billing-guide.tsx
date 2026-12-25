import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSection } from './guide-section'

const tags = linkTags({ guests: '/docs/people#invite-a-guest' })

export const BillingGuidePage = () => {
  const copy = useCopy('billingGuide')
  return <>
    <GuideSection copy={copy.access} id="who-can-see-billing" />
    <GuideSection copy={copy.setup} id="set-up-billing" />
    <GuideSection copy={copy.trial} id="free-trial" />
    <GuideSection copy={copy.seats} id="seats-and-invitations" tags={tags} />
    <GuideSection copy={copy.credits} id="prepaid-usage" />
    <GuideSection copy={copy.usage} id="credit-usage" />
    <GuideSection copy={copy.creditBudgets} id="credit-budgets" />
    <GuideSection copy={copy.storage} id="storage-quotas" />
    <GuideSection copy={copy.topUp} id="top-up-credits" />
    <GuideSection copy={copy.addOns} id="subscriptions-and-add-ons" />
    <GuideSection copy={copy.history} id="billing-history" />
    <GuideSection copy={copy.recovery} id="restore-access" />
  </>
}
