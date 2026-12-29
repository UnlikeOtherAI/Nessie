import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import type { NewsletterRecordRef } from '@nessie/schemas'

import { useNewsletterCampaign } from '../../../../facades/comms-newsletter/hooks'
import { EmptyState } from '../../../shared/EmptyState'
import { PageBody } from '../../../shared/PageBody'
import { QueryState } from '../../../shared/QueryState'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { CampaignReport } from './CampaignReport'
import { CampaignSetup } from './CampaignSetup'

/**
 * One campaign: its setup until it goes, its report from then on. Which of
 * the two it is is the campaign's own status, so a send or a schedule made
 * here, by somebody else or by an agent turns the page over by itself. A
 * campaign that is not the team's, or was deleted, is simply not there.
 */
export const CampaignScreen = ({ campaignId, now, onBackToList, onEditContent, onOpenCampaign, onOpenRecord }: {
  campaignId: string
  now: number
  onBackToList: () => void
  onEditContent: (id: string) => void
  onOpenCampaign: (id: string) => void
  onOpenRecord: (record: NewsletterRecordRef) => void
}) => {
  const { t } = useTranslation('commsNewsletter')
  const campaign = useNewsletterCampaign(campaignId)
  if (!campaign.data) {
    const gone = campaign.error instanceof ApiClientError && campaign.error.status === 404
    return (
      <>
        <ScreenHeader onBack={onBackToList} title={t('home.title')} />
        <PageBody>
          {gone ? <EmptyState>{t('campaign.notFound')}</EmptyState> : (
            <QueryState errorLabel={t('campaign.loadFailed')} loadingLabel={t('campaign.loading')} query={campaign}>
              {() => null}
            </QueryState>
          )}
        </PageBody>
      </>
    )
  }
  return campaign.data.status === 'sent' || campaign.data.status === 'sending' ? (
    <CampaignReport
      campaign={campaign.data}
      key={campaign.data.id}
      now={now}
      onBackToList={onBackToList}
      onDuplicated={onOpenCampaign}
      onOpenCampaign={onOpenCampaign}
      onOpenRecord={onOpenRecord}
    />
  ) : (
    <CampaignSetup
      campaign={campaign.data}
      // A draft opened after another has its own fields to hold: nothing typed into one may land in the next.
      key={campaign.data.id}
      now={now}
      onBackToList={onBackToList}
      onDuplicated={onOpenCampaign}
      onEditContent={() => onEditContent(campaignId)}
    />
  )
}
