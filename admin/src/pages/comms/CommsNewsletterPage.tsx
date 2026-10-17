import { useOpenRoute } from '../../navigation/useOpenRoute'

import { NewsletterHome } from '../../components/features/comms/newsletter/NewsletterHome'
import { newsletterCampaignPath } from '../../components/features/comms/newsletter/newsletter-model'
import { signupFormPath } from '../../components/features/comms/newsletter/signup/signup-model'

export const campaignPath = newsletterCampaignPath

/** Clients › Newsletter (docs/standards/newsletter.md). */
export const CommsNewsletterPage = () => {
  const navigate = useOpenRoute()
  return (
    <NewsletterHome now={Date.now()} onOpenCampaign={(id) => void navigate(campaignPath(id))}
      onOpenForm={(id) => void navigate(signupFormPath(id))} />
  )
}
