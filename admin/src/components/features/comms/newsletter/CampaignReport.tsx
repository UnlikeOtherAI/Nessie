import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'

import { useTabParam } from '../../../../navigation/useTabParam'
import { Pill } from '../../../primitives/Pill'
import { TabBar } from '../../../primitives/TabBar'
import { DataTable } from '../../../shared/DataTable'
import { EmptyState } from '../../../shared/EmptyState'
import { KeyValueList } from '../../../shared/KeyValueList'
import { ListToolbar } from '../../../shared/ListToolbar'
import { PageBody, Section } from '../../../shared/PageBody'
import type { PageHeaderAction } from '../../../shared/page-header-action-types'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { StatGrid, StatTile } from '../../../shared/StatTile'
import { DuplicateCampaignDialog, ResendDialog } from './CampaignDialogs'
import { EmailPreviewDialog } from './email-builder/EmailPreviewDialog'
import { FirstDayChart } from './FirstDayChart'
import { RecipientsTable } from './RecipientsTable'
import { formatCount, formatMoment, formatPercent } from './newsletter-format'
import {
  RECIPIENT_FILTERS, UNSUBSCRIBE_REASONS, averageRates, bounceRate, clickRate, compareToAverage, effectiveAgent,
  matchesRecipientFilter, openRate, recipientCounts, recipientCountsFromStats, resendAudience, type Campaign,
  type RecipientFilter,
} from './newsletter-model'
import { Notice } from '../../../primitives/Notice'
import { newsletterActions, recipientsOf, useNewsletterState } from './newsletter-store'

const TABS = ['overview', 'recipients'] as const
type Tab = (typeof TABS)[number]

/**
 * A sent campaign: who got it, what they did with it, and what to do next.
 * Four numbers lead because they are the four questions; the comparison
 * says whether they are good for this team; the first day's curve says when
 * people read; links say what they wanted; reasons say why some left; and
 * the follow-up line names the agent acting on all of it. Recipients is the
 * same data person by person.
 */
export const CampaignReport = ({ campaign, onDuplicated, onOpenCampaign, onOpenContact }: {
  campaign: Campaign
  onDuplicated: (id: string) => void
  onOpenCampaign: (id: string) => void
  onOpenContact: (contactId: string) => void
}) => {
  const { i18n, t } = useTranslation('commsNewsletter')
  const locale = i18n.language
  const state = useNewsletterState()
  const [tab, setTab] = useTabParam<Tab>('tab', TABS, 'overview', { clears: ['show', 'q'] })
  const [show, setShow] = useTabParam<RecipientFilter>('show', RECIPIENT_FILTERS, 'all')
  const [params, setParams] = useSearchParams()
  const query = params.get('q') ?? ''
  const [dialog, setDialog] = useState<'duplicate' | 'preview' | 'resend' | null>(null)
  const stats = campaign.stats
  const list = state.lists.find((row) => row.id === campaign.listId) ?? null
  const average = averageRates(state.campaigns)
  const audience = resendAudience(campaign, list)
  const rows = recipientsOf(campaign)
  // The strip counts the whole send; the table holds the page of people the read returned.
  const counts = stats ? recipientCountsFromStats(stats) : recipientCounts(rows)
  const justSent = campaign.status === 'sending'
  const shown = rows.filter((row) => matchesRecipientFilter(row, show)
    && (!query.trim() || `${row.name} ${row.email}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())))
  const agentChoice = effectiveAgent(campaign, state.settings.followUp)
  const agent = agentChoice ? state.agents.find((row) => row.id === agentChoice.agentId) ?? null : null
  const resends = state.campaigns.filter((row) => row.resend?.of === campaign.id)
  const original = campaign.resend ? state.campaigns.find((row) => row.id === campaign.resend?.of) ?? null : null
  const left = stats ? stats.unsubscribed.all + stats.unsubscribed.list : 0

  const actions: PageHeaderAction[] = [
    ...(audience.newPeople + audience.unopened > 0
      ? [{ icon: 'refresh' as const, id: 'resend', label: t('actions.resend'), onSelect: () => setDialog('resend'), primary: true, priority: 100 }]
      : []),
    { icon: 'eye', id: 'preview', label: t('actions.viewEmail'), onSelect: () => setDialog('preview'), priority: 50 },
    { icon: 'copy', id: 'duplicate', label: t('actions.duplicate'), onSelect: () => setDialog('duplicate'), priority: 40 },
  ]
  const comparison = (value: number, baseline: number) => {
    const verdict = compareToAverage(value, baseline)
    return verdict === 'typical' ? t('report.typical', { average: formatPercent(baseline, locale) })
      : t(`report.${verdict}`, { average: formatPercent(baseline, locale) })
  }

  return (
    <>
      <ScreenHeader actions={actions} onBack={() => undefined} title={campaign.name} />
      <PageBody className="gap-5">
        <div className="grid gap-1 text-sm text-[color:var(--tx2)]">
          <div className="flex flex-wrap items-center gap-2">
            <Pill height="control" radius="chip" tone={campaign.status === 'sending' ? 'accent' : 'success'}>{t(`status.${campaign.status}`)}</Pill>
            <span>{t('report.sentLine', { count: stats?.recipients ?? 0, list: list?.name ?? '', when: formatMoment(campaign.sentAt ?? '', locale) })}</span>
          </div>
          <div className="truncate text-[color:var(--tx)]">{t('report.subjectLine', { subject: campaign.subject })}</div>
          {original ? (
            <div>
              {t('report.isResendOf')}{' '}
              <button className="text-[color:var(--lnk)] hover:underline" onClick={() => onOpenCampaign(original.id)} type="button">{original.name}</button>
            </div>
          ) : null}
        </div>
        <TabBar
          ariaLabel={t('report.tabsLabel')}
          items={TABS.map((value) => ({ label: t(`report.tabs.${value}`), value }))}
          onChange={setTab}
          value={tab}
        />
        {tab === 'overview' && justSent ? (
          <Notice role="status" tone="info">{t('report.justSent')}</Notice>
        ) : tab === 'overview' && stats ? (
          <>
            <StatGrid className="lg:grid-cols-4">
              <StatTile detail={comparison(openRate(stats), average.open)} label={t('outcomes.opened')} value={formatPercent(openRate(stats), locale)} />
              <StatTile detail={comparison(clickRate(stats), average.click)} label={t('outcomes.clicked')} value={formatPercent(clickRate(stats), locale)} />
              <StatTile
                detail={left > 0
                  ? t('report.leftDetail', { all: stats.unsubscribed.all, fromList: stats.unsubscribed.list })
                  : t('report.nobodyLeft')}
                label={t('outcomes.unsubscribed')}
                tone={left > 0 ? 'warning' : 'default'}
                value={formatCount(left, locale)}
              />
              <StatTile detail={t('report.bouncedDetail', { rate: formatPercent(bounceRate(stats), locale) })} label={t('outcomes.bounced')}
                tone={bounceRate(stats) > 0.02 ? 'danger' : 'default'} value={formatCount(stats.bounced, locale)} />
            </StatGrid>
            {/* Totals of opens and clicks are not decisions; delivery and spam marks are, so only those stay. */}
            <KeyValueList
              items={[
                { label: t('report.delivered'), value: t('report.deliveredValue', { count: stats.delivered, total: stats.recipients }) },
                ...(stats.complaints > 0 ? [{ label: t('report.complaints'), value: formatCount(stats.complaints, locale) }] : []),
              ]}
              layout="grid"
            />
            <Section description={t('report.firstDayHelp')} title={t('report.firstDay')}>
              <FirstDayChart stats={stats} />
            </Section>
            {stats.links.length > 0 ? (
              <Section description={t('report.linksHelp')} title={t('report.links')}>
                <DataTable
                  columns={[
                    { header: t('report.link'), key: 'link', render: (link) => (
                      <div className="min-w-0">
                        <div className="truncate font-medium">{link.label}</div>
                        <div className="truncate text-xs text-[color:var(--tx3)]">{link.url}</div>
                      </div>
                    ) },
                    { align: 'right', header: t('report.peopleClicked'), key: 'people', render: (link) => formatCount(link.clickedUnique, locale) },
                    { align: 'right', header: t('report.totalClicks'), hideWhenNarrow: true, key: 'clicks', render: (link) => formatCount(link.clicksTotal, locale) },
                  ]}
                  expandable={false}
                  label={t('report.links')}
                  rowKey={(link) => link.url}
                  rows={[...stats.links]}
                />
              </Section>
            ) : null}
            {left > 0 ? (
              <Section description={t('report.reasonsHelp')} title={t('report.reasons')}>
                <KeyValueList
                  items={[...UNSUBSCRIBE_REASONS, 'unspecified' as const]
                    .filter((reason) => stats.unsubscribeReasons[reason] > 0)
                    .map((reason) => ({ label: t(`reasons.${reason}`), value: formatCount(stats.unsubscribeReasons[reason], locale) }))}
                />
              </Section>
            ) : null}
            <Section description={t('report.followUpHelp')} title={t('report.followUp')}>
              {agent ? (
                <p className="text-sm text-[color:var(--tx)]">
                  {t('report.followUpLine', { name: agent.name })}{' '}
                  <Link className="text-[color:var(--lnk)] hover:underline" to={`/channels/dm/${encodeURIComponent(agent.id)}`}>
                    {t('report.openConversation', { name: agent.name })}
                  </Link>
                </p>
              ) : (
                <p className="text-sm text-[color:var(--tx2)]">{t('report.noFollowUp')}</p>
              )}
            </Section>
            {resends.length > 0 ? (
              <Section title={t('report.resends')}>
                <ul className="grid gap-1 text-sm">
                  {resends.map((resend) => (
                    <li key={resend.id}>
                      <button className="text-[color:var(--lnk)] hover:underline" onClick={() => onOpenCampaign(resend.id)} type="button">
                        {t('report.resendRow', { count: resend.stats?.recipients ?? 0, when: formatMoment(resend.sentAt ?? '', locale) })}
                      </button>
                    </li>
                  ))}
                </ul>
              </Section>
            ) : null}
          </>
        ) : tab === 'recipients' ? (
          <>
            <ListToolbar
              count={stats && shown.length < counts[show]
                ? t('recipients.showing', { shown: shown.length, total: counts[show] })
                : t('recipients.count', { count: shown.length })}
              search={{
                label: t('recipients.search'),
                onChange: (value) => setParams((previous) => {
                  const next = new URLSearchParams(previous)
                  if (value.trim()) next.set('q', value)
                  else next.delete('q')
                  return next
                }, { replace: true }),
                value: query,
              }}
            >
              <TabBar
                ariaLabel={t('recipients.filterLabel')}
                items={RECIPIENT_FILTERS.map((value) => ({ count: counts[value], label: t(`recipients.filters.${value}`), value }))}
                onChange={setShow}
                role="radiogroup"
                size="sm"
                value={show}
              />
            </ListToolbar>
            {shown.length === 0 ? <EmptyState>{t('recipients.empty')}</EmptyState> : <RecipientsTable onOpenContact={onOpenContact} rows={shown} />}
          </>
        ) : null}
      </PageBody>
      {dialog === 'resend' ? (
        <ResendDialog campaign={campaign} list={list} onClose={() => setDialog(null)}
          onResend={(choice, subject) => {
            const resend = newsletterActions.resendCampaign(campaign.id, choice, subject)
            setDialog(null)
            if (resend) onOpenCampaign(resend.id)
          }}
          open />
      ) : null}
      <DuplicateCampaignDialog campaign={dialog === 'duplicate' ? campaign : null} onClose={() => setDialog(null)}
        onDuplicate={(name) => {
          const copy = newsletterActions.duplicateCampaign(campaign.id, name)
          setDialog(null)
          if (copy) onDuplicated(copy.id)
        }} />
      <EmailPreviewDialog campaign={campaign} onClose={() => setDialog(null)} open={dialog === 'preview'} />
    </>
  )
}
