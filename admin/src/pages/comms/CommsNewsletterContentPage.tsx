import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'

import { NewsletterBuilder } from '../../components/features/comms/newsletter/builder/NewsletterBuilder'
import { EmptyState } from '../../components/shared/EmptyState'
import { PageBody } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { useNewsletterCampaign, useRefreshNewsletter } from '../../facades/comms-newsletter/hooks'
import { campaignPath } from './CommsNewsletterPage'

/**
 * The email builder for one draft. Only a draft's email is edited: a campaign
 * that is scheduled or went out opens its own page instead. Done returns to
 * the campaign, which then reads the email the builder wrote.
 */
export const CommsNewsletterContentPage = () => {
  const { t } = useTranslation('commsNewsletter')
  const navigate = useOpenRoute()
  const { campaignId = '' } = useParams()
  const campaign = useNewsletterCampaign(campaignId)
  const refresh = useRefreshNewsletter()
  // The builder takes the email once. Loading a newer version starts a fresh one over it.
  const [opened, setOpened] = useState(0)
  const back = () => void navigate(campaignId ? campaignPath(campaignId) : '/comms/newsletter')
  const status = campaign.data?.status
  useEffect(() => {
    if (status && status !== 'draft') void navigate(campaignPath(campaignId), { replace: true })
  }, [campaignId, navigate, status])

  if (!campaign.data || campaign.data.status !== 'draft') {
    return (
      <>
        <ScreenHeader onBack={() => void navigate('/comms/newsletter')} title={t('home.title')} />
        <PageBody>
          <QueryState errorLabel={t('campaign.loadFailed')} loadingLabel={t('campaign.loading')} query={campaign}>
            {() => <EmptyState>{t('campaign.notFound')}</EmptyState>}
          </QueryState>
        </PageBody>
      </>
    )
  }
  return (
    <NewsletterBuilder
      campaign={campaign.data}
      key={`${campaign.data.id}:${opened}`}
      onDone={() => { void refresh(); back() }}
      onReload={() => { void campaign.refetch().then(() => setOpened((count) => count + 1)) }}
    />
  )
}
