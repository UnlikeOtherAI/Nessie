import { useCopy } from '../i18n/catalog'
import { GuideSection } from './guide-section'

export const BillingGuidePage = () => {
  const copy = useCopy('billingGuide')
  return <>
    <GuideSection copy={copy.access} id="who-can-see-billing" />
    <GuideSection copy={copy.setup} id="set-up-billing" />
    <GuideSection copy={copy.seats} id="seats-and-invitations" />
    <GuideSection copy={copy.credits} id="prepaid-usage" />
    <GuideSection copy={copy.creditBudgets} id="credit-budgets" />
    <GuideSection copy={copy.topUp} id="top-up-credits" />
    <GuideSection copy={copy.addOns} id="subscriptions-and-add-ons" />
    <GuideSection copy={copy.history} id="billing-history" />
    <GuideSection copy={copy.recovery} id="restore-access" />
  </>
}
