import { useNewsletterSendAuthorization } from '../../../../facades/comms-newsletter/send-authorization'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { NewsletterCampaign, NewsletterRecordRef } from '@nessie/schemas'

import { useContactLists } from '../../../../facades/comms-contact-lists/hooks'
import {
  useNewsletterAgents,
  useNewsletterCampaigns,
  useNewsletterReport,
  useNewsletterSettings,
} from '../../../../facades/comms-newsletter/hooks'
import { useTabParam } from '../../../../navigation/useTabParam'
import { TabBar } from '../../../primitives/TabBar'
import { PageBody } from '../../../shared/PageBody'
import type { PageHeaderAction } from '../../../shared/page-header-action-types'
import { QueryState } from '../../../shared/QueryState'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { DuplicateCampaignDialog } from './CampaignDialogs'
import { StatusPill } from './CampaignsTable'
import { EmailPreviewDialog } from './email/EmailPreviewDialog'
import { formatMoment } from './newsletter-format'
import { RecipientsTab } from './RecipientsTab'
import { ReportOverview } from './ReportOverview'
import { ResendDialog } from './ResendDialog'
import { SendingProgress } from './SendingProgress'

const TABS = ['overview', 'recipients'] as const
type Tab = (typeof TABS)[number]

/**
 * A campaign that is going out or has gone: who got it, what they did with
 * it, and what to do next. While it is going out the page says how far it has
 * got; once it has all gone, the report. Recipients is the same send person
 * by person. Resend is offered when the send left somebody to reach.
 */
export const CampaignReport = ({ campaign, now, onBackToList, onDuplicated, onOpenCampaign, onOpenRecord }: {
  campaign: NewsletterCampaign
  now: number
  onBackToList: () => void
  onDuplicated: (id: string) => void
  onOpenCampaign: (id: string) => void
  onOpenRecord: (record: NewsletterRecordRef) => void
}) => {
  const { i18n, t } = useTranslation('commsNewsletter')
  const locale = i18n.language
  const [tab, setTab] = useTabParam<Tab>('tab', TABS, 'overview', { clears: ['show', 'q'] })
  const [dialog, setDialog] = useState<'duplicate' | 'preview' | 'resend' | null>(null)
  const sending = campaign.status === 'sending'
  const authorization = useNewsletterSendAuthorization(campaign.id, sending)
  const report = useNewsletterReport(campaign.id, !sending)
  const campaigns = useNewsletterCampaigns()
  const lists = useContactLists()
  const agents = useNewsletterAgents(!sending)
  const settings = useNewsletterSettings()
  const held = sending && (campaign.paused !== null || !authorization.data || authorization.data.status !== 'active')
  const counts = campaign.counts
  const listName = lists.data?.find((row) => row.id === campaign.listId)?.name ?? ''
  const original = campaign.resend
    ? campaigns.data?.find((row) => row.id === campaign.resend?.of) ?? null : null
  const resendAudience = sending ? null : report.data?.resendAudience ?? null

  // What the overview is drawn from beside the campaign itself.
  const support = {
    isError: report.isError || campaigns.isError || agents.isError || settings.isError,
    isLoading: report.isLoading || campaigns.isLoading || agents.isLoading || settings.isLoading,
    refetch: () => Promise.all([report.refetch(), campaigns.refetch(), agents.refetch(), settings.refetch()]),
  }
  const actions: PageHeaderAction[] = [
    ...(resendAudience && resendAudience.newPeople + resendAudience.unopened > 0
      ? [{ icon: 'refresh' as const, id: 'resend', label: t('actions.resend'), onSelect: () => setDialog('resend'),
          primary: true, priority: 100 }]
      : []),
    { icon: 'eye', id: 'preview', label: t('actions.viewEmail'), onSelect: () => setDialog('preview'), priority: 50 },
    { icon: 'copy', id: 'duplicate', label: t('actions.duplicate'), onSelect: () => setDialog('duplicate'), priority: 40 },
  ]

  return (
    <>
      <ScreenHeader actions={actions} onBack={onBackToList} title={campaign.name} />
      <PageBody className="gap-5">
        <div className="grid gap-1 text-sm text-[color:var(--tx2)]">
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill paused={campaign.paused !== null
              || sending && !!authorization.data && authorization.data.status !== 'active'} status={campaign.status} />
            <span>
              {/* The list may be gone since: the send is still the record of who it went to. */}
              {held ? listName : t(`report.${sending ? 'sendingLine' : 'sentLine'}${listName ? '' : 'NoList'}`, {
                count: counts?.recipients ?? 0, list: listName,
                when: formatMoment(campaign.sentAt ?? campaign.updatedAt, locale),
              })}
            </span>
          </div>
          <div className="truncate text-[color:var(--tx)]">{t('report.subjectLine', { subject: campaign.subject })}</div>
          {original ? (
            <div>
              {t('report.isResendOf')}{' '}
              <button className="text-[color:var(--lnk)] hover:underline" onClick={() => onOpenCampaign(original.id)}
                type="button">{original.name}</button>
            </div>
          ) : null}
        </div>
        <TabBar
          ariaLabel={t('report.tabsLabel')}
          items={TABS.map((value) => ({ label: t(`report.tabs.${value}`), value }))}
          onChange={setTab}
          value={tab}
        />
        {tab === 'recipients' ? (
          <RecipientsTab campaignId={campaign.id} counts={counts} onOpenRecord={onOpenRecord} />
        ) : !counts ? null : sending ? (
          <SendingProgress authorization={authorization} campaign={campaign} counts={counts} paused={campaign.paused} />
        ) : (
          <QueryState errorLabel={t('report.loadFailed')} loadingVariant="detail"
            loadingLabel={t('report.loading')} query={support}>
            {() => report.data ? (
              <ReportOverview
                agents={agents.data ?? []}
                campaign={campaign}
                campaigns={campaigns.data ?? []}
                counts={counts}
                followUp={settings.data?.followUp ?? { byList: {}, defaultAgentId: null }}
                now={now}
                onOpenCampaign={onOpenCampaign}
                report={report.data}
              />
            ) : null}
          </QueryState>
        )}
      </PageBody>
      {dialog === 'resend' && resendAudience ? (
        <ResendDialog
          audience={resendAudience}
          campaign={campaign}
          listName={listName || t('resend.theList')}
          onClose={() => setDialog(null)}
          onSent={(id) => { setDialog(null); onOpenCampaign(id) }}
        />
      ) : null}
      <DuplicateCampaignDialog campaign={dialog === 'duplicate' ? campaign : null} onClose={() => setDialog(null)}
        onDuplicated={(id) => { setDialog(null); onDuplicated(id) }} />
      <EmailPreviewDialog
        email={{
          content: campaign.content, fromName: campaign.fromName, previewText: campaign.previewText,
          senderAddress: campaign.sender?.address ?? null, subject: campaign.subject,
        }}
        onClose={() => setDialog(null)}
        open={dialog === 'preview'}
        sent={campaign.sendContext}
      />
    </>
  )
}
