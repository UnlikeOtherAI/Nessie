import { useTranslation } from 'react-i18next'
import { newsletterDelivered, type CommsContactList, type NewsletterCampaignSummary } from '@nessie/schemas'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

import { useTabParam } from '../../../../navigation/useTabParam'
import { TabBar } from '../../../primitives/TabBar'
import { Pill } from '../../../primitives/Pill'
import { ChartDataTable } from '../../../shared/ChartDataTable'
import { DataTable } from '../../../shared/DataTable'
import { EmptyState } from '../../../shared/EmptyState'
import { Section } from '../../../shared/PageBody'
import { StatGrid, StatTile } from '../../../shared/StatTile'
import { formatCount, formatDay, formatPercent } from './newsletter-format'
import {
  averageRates, clickRate, compareToAverage, openRate, settledCounts, unsubscribedCount,
} from './newsletter-model'

const RANGES = ['3m', '12m', 'all'] as const
type Range = (typeof RANGES)[number]

const since = (range: Range, now: number): number =>
  range === 'all' ? 0 : now - (range === '3m' ? 92 : 366) * 86_400_000

const axisStyle = { fill: 'var(--tx3)', fontSize: 11 } as const

type Point = { campaign: string; click: number; day: string; id: string; open: number }

const ChartTooltip = ({ active, payload }: { active?: boolean; payload?: Array<{ payload?: Point }> }) => {
  const { i18n, t } = useTranslation('commsNewsletter')
  const point = payload?.[0]?.payload
  if (!active || !point) return null
  return (
    <div className="rounded border border-[color:var(--sep)] bg-[color:var(--panel)] px-2 py-1.5 text-xs text-[color:var(--tx)] shadow">
      <div className="font-medium">{point.campaign}</div>
      <div className="text-[color:var(--tx3)]">{formatDay(point.day, i18n.language)}</div>
      <div>{t('performance.tooltip', { clicked: formatPercent(point.click, i18n.language), opened: formatPercent(point.open, i18n.language) })}</div>
    </div>
  )
}

const Comparison = ({ value, average }: { average: number; value: number }) => {
  const { t } = useTranslation('commsNewsletter')
  const verdict = compareToAverage(value, average)
  if (verdict === 'typical') return null
  return (
    <Pill radius="chip" size="sm" tone={verdict === 'above' ? 'success' : 'warning'} uppercase={false}>
      {t(`performance.${verdict}`)}
    </Pill>
  )
}

/**
 * How the newsletters are doing, across campaigns: the team's own averages
 * as the baseline, the trend over time, and every sent campaign ranked so the
 * ones to copy and the ones to avoid are at the two ends. Rates are of
 * delivered emails; the range is the person's, kept in the address.
 */
export const PerformanceTab = ({ campaigns, lists, now, onOpen }: {
  campaigns: readonly NewsletterCampaignSummary[]
  /** Named for the ranked rows: the list each campaign went to. */
  lists: readonly CommsContactList[]
  now: number
  onOpen: (id: string) => void
}) => {
  const { i18n, t } = useTranslation('commsNewsletter')
  const locale = i18n.language
  const [range, setRange] = useTabParam<Range>('range', RANGES, '12m')
  // Only a campaign that has finished going out has numbers to judge.
  const sent = campaigns
    .flatMap((campaign) => {
      const counts = settledCounts(campaign)
      return counts && campaign.sentAt && new Date(campaign.sentAt).getTime() >= since(range, now)
        ? [{ ...campaign, counts, sentAt: campaign.sentAt }] : []
    })
    .sort((a, b) => a.sentAt.localeCompare(b.sentAt))
  type Sent = (typeof sent)[number]
  const average = averageRates(sent)
  const ranked = [...sent].sort((a, b) => openRate(b.counts) - openRate(a.counts))
  const points: Point[] = sent.map((campaign) => ({
    campaign: campaign.name, click: clickRate(campaign.counts), day: campaign.sentAt, id: campaign.id,
    open: openRate(campaign.counts),
  }))
  const left = (campaign: Sent) => unsubscribedCount(campaign.counts)
  const unsubscribed = sent.reduce((sum, campaign) => sum + left(campaign), 0)
  const delivered = sent.reduce((sum, campaign) => sum + newsletterDelivered(campaign.counts), 0)
  const mostLeft = [...sent].sort((a, b) => left(b) - left(a))[0]

  return (
    <div className="grid gap-6">
      <TabBar
        ariaLabel={t('performance.rangeLabel')}
        items={RANGES.map((value) => ({ label: t(`performance.range.${value}`), value }))}
        onChange={setRange}
        role="radiogroup"
        size="sm"
        value={range}
      />
      {sent.length === 0 ? (
        <EmptyState>{t('performance.empty')}</EmptyState>
      ) : (
        <>
          <StatGrid className="lg:grid-cols-3">
            <StatTile detail={t('performance.sentCount', { count: sent.length })} label={t('performance.avgOpened')}
              value={formatPercent(average.open, locale)} />
            <StatTile detail={t('performance.ofDelivered', { count: delivered })} label={t('performance.avgClicked')}
              value={formatPercent(average.click, locale)} />
            <StatTile
              detail={t('performance.unsubscribedDetail', { rate: formatPercent(average.unsubscribe, locale) })}
              label={t('performance.unsubscribed')}
              tone={unsubscribed > 0 ? 'warning' : 'default'}
              value={formatCount(unsubscribed, locale)}
            />
          </StatGrid>
          {/* The ranked table names the best; the one fact it cannot show is which letter cost the most people. */}
          {mostLeft && left(mostLeft) > 0 ? (
            <p className="text-sm text-[color:var(--tx2)]">
              {t('performance.standsOut', { count: left(mostLeft), left: mostLeft.name })}
            </p>
          ) : null}
          <Section description={t('performance.trendHelp')} title={t('performance.trend')}>
            <div className="relative h-56 w-full">
              <ChartDataTable
                caption={t('performance.trend')}
                columns={[t('table.campaign'), t('performance.opened'), t('performance.clicked')]}
                rows={points.map((point) => ({
                  key: point.id, label: `${point.campaign} · ${formatDay(point.day, locale)}`,
                  values: [formatPercent(point.open, locale), formatPercent(point.click, locale)],
                }))}
              />
              <ResponsiveContainer height="100%" width="100%">
                <LineChart data={points} margin={{ bottom: 0, left: 0, right: 8, top: 4 }}>
                  <CartesianGrid stroke="var(--sep)" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="day" stroke="var(--sep)" tick={axisStyle} tickFormatter={(value) => formatDay(String(value), locale)}
                    tickLine={false} />
                  <YAxis domain={[0, 'auto']} stroke="var(--sep)" tick={axisStyle}
                    tickFormatter={(value) => formatPercent(Number(value), locale)} tickLine={false} width={48} />
                  <Tooltip content={<ChartTooltip />} cursor={{ stroke: 'var(--overlay)' }} />
                  <Line dataKey="open" dot={{ r: 3 }} isAnimationActive={false} name={t('performance.opened')}
                    stroke="var(--accent)" strokeWidth={2} type="monotone" />
                  <Line dataKey="click" dot={{ r: 3 }} isAnimationActive={false} name={t('performance.clicked')}
                    stroke="var(--success-text)" strokeWidth={2} type="monotone" />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <div className="flex gap-4 text-xs text-[color:var(--tx3)]">
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-[color:var(--accent)]" />{t('performance.opened')}</span>
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-[color:var(--success-text)]" />{t('performance.clicked')}</span>
            </div>
          </Section>
          <Section description={t('performance.rankedHelp')} title={t('performance.ranked')}>
            <DataTable
              columns={[
                { header: t('table.campaign'), key: 'name', render: (campaign) => (
                  <div className="min-w-0">
                    <div className="truncate font-medium">{campaign.name}</div>
                    <div className="text-xs text-[color:var(--tx3)]">
                      {[formatDay(campaign.sentAt, locale), lists.find((list) => list.id === campaign.listId)?.name]
                        .filter(Boolean).join(' · ')}
                    </div>
                  </div>
                ) },
                { align: 'right', header: t('table.opened'), key: 'opened', render: (campaign) => (
                  <span className="inline-flex items-center gap-2">
                    <Comparison average={average.open} value={openRate(campaign.counts)} />
                    {formatPercent(openRate(campaign.counts), locale)}
                  </span>
                ) },
                { align: 'right', header: t('table.clicked'), hideWhenNarrow: true, key: 'clicked', render: (campaign) => (
                  <span className="inline-flex items-center gap-2">
                    <Comparison average={average.click} value={clickRate(campaign.counts)} />
                    {formatPercent(clickRate(campaign.counts), locale)}
                  </span>
                ) },
                { align: 'right', header: t('table.left'), hideWhenNarrow: true, key: 'left',
                  render: (campaign) => formatCount(left(campaign), locale) },
              ]}
              expandable={false}
              label={t('performance.ranked')}
              onRowClick={(campaign) => onOpen(campaign.id)}
              rowActionLabel={(campaign) => t('table.open', { name: campaign.name })}
              rowKey={(campaign) => campaign.id}
              rows={ranked}
            />
          </Section>
        </>
      )}
    </div>
  )
}
