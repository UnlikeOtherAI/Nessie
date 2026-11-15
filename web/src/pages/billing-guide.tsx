import { useCopy } from '../i18n/catalog'
import { GuideSection } from './guide-section'

export const BillingGuidePage = () => {
  const copy = useCopy('billingGuide')
  return <>
    <GuideSection copy={copy.setup} id="set-up-billing" />
    <GuideSection copy={copy.seats} id="seats-and-invitations" />
    <GuideSection copy={copy.credits} id="prepaid-usage" />
    <GuideSection copy={copy.recovery} id="restore-access" />
  </>
}
