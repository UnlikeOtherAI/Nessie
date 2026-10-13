import { useNavigate } from 'react-router-dom'

import { NewsletterHome } from '../../components/features/comms/newsletter/NewsletterHome'
import { usePresetTemplates } from '../../components/features/comms/newsletter/newsletter-presets'

export const campaignPath = (id: string): string => `/comms/newsletter/campaigns/${encodeURIComponent(id)}`

/** Clients › Newsletter (docs/plans/2026-10-13-newsletter-campaigns-ui.md). */
export const CommsNewsletterPage = () => {
  const navigate = useNavigate()
  usePresetTemplates()
  return <NewsletterHome now={Date.now()} onOpenCampaign={(id) => void navigate(campaignPath(id))} />
}
