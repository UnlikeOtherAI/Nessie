import { useNavigate } from 'react-router-dom'

import { NewsletterHome } from '../../components/features/comms/newsletter/NewsletterHome'
import { newsletterCampaignPath } from '../../components/features/comms/newsletter/newsletter-model'

export const campaignPath = newsletterCampaignPath

/** Clients › Newsletter (docs/standards/newsletter.md). */
export const CommsNewsletterPage = () => {
  const navigate = useNavigate()
  return <NewsletterHome now={Date.now()} onOpenCampaign={(id) => void navigate(campaignPath(id))} />
}
