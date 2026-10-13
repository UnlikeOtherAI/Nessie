import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router-dom'

import { CampaignReport } from '../../components/features/comms/newsletter/CampaignReport'
import { CampaignSetup } from '../../components/features/comms/newsletter/CampaignSetup'
import { usePresetTemplates } from '../../components/features/comms/newsletter/newsletter-presets'
import { useNewsletterState } from '../../components/features/comms/newsletter/newsletter-store'
import { EmptyState } from '../../components/shared/EmptyState'
import { PageBody } from '../../components/shared/PageBody'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { campaignPath } from './CommsNewsletterPage'

/** One campaign: its setup until it is sent, its report after. */
export const CommsNewsletterCampaignPage = () => {
  const { t } = useTranslation('commsNewsletter')
  const navigate = useNavigate()
  const { campaignId = '' } = useParams()
  const { campaigns } = useNewsletterState()
  usePresetTemplates()
  const campaign = campaigns.find((row) => row.id === campaignId) ?? null
  if (!campaign) {
    return (
      <>
        <ScreenHeader onBack={() => void navigate('/comms/newsletter')} title={t('home.title')} />
        <PageBody><EmptyState>{t('campaign.notFound')}</EmptyState></PageBody>
      </>
    )
  }
  const open = (id: string) => void navigate(campaignPath(id))
  return campaign.status === 'sent' || campaign.status === 'sending' ? (
    <CampaignReport
      campaign={campaign}
      onDuplicated={open}
      onOpenCampaign={open}
      onOpenContact={(contactId) => void navigate(`/comms/customers/${encodeURIComponent(contactId)}`)}
    />
  ) : (
    <CampaignSetup
      campaign={campaign}
      now={Date.now()}
      onDeleted={() => void navigate('/comms/newsletter')}
      onDuplicated={open}
      onEditContent={() => void navigate(`${campaignPath(campaign.id)}/content`)}
    />
  )
}
