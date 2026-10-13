import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router-dom'

import { EmailBuilder } from '../../components/features/comms/newsletter/email-builder/EmailBuilder'
import { usePresetTemplates } from '../../components/features/comms/newsletter/newsletter-presets'
import { useNewsletterState } from '../../components/features/comms/newsletter/newsletter-store'
import { EmptyState } from '../../components/shared/EmptyState'
import { PageBody } from '../../components/shared/PageBody'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { campaignPath } from './CommsNewsletterPage'

/** The email builder for one campaign; Done returns to the campaign. */
export const CommsNewsletterContentPage = () => {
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
  return <EmailBuilder campaign={campaign} onDone={() => void navigate(campaignPath(campaign.id))} />
}
