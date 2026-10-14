import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import {
  NEWSLETTER_UNSUBSCRIBE_REASONS,
  newsletterDelivered,
  newsletterEffectiveAgent,
  type NewsletterAgent,
  type NewsletterCampaign,
  type NewsletterCampaignCounts,
  type NewsletterCampaignReport,
  type NewsletterCampaignSummary,
  type NewsletterFollowUp,
} from '@nessie/schemas'

import { Notice } from '../../../primitives/Notice'
import { DataTable } from '../../../shared/DataTable'
import { KeyValueList } from '../../../shared/KeyValueList'
import { Section } from '../../../shared/PageBody'
import { StatGrid, StatTile } from '../../../shared/StatTile'
import { FirstDayChart } from './FirstDayChart'
import { formatCount, formatMoment, formatPercent } from './newsletter-format'
import {
  averageRates, bounceRate, clickRate, compareToAverage, openRate, skippedReasons, skippedTotal, unsubscribedCount,
} from './newsletter-model'

const DAY_MS = 86_400_000
const REASONS = [...NEWSLETTER_UNSUBSCRIBE_REASONS, 'unspecified'] as const

/**
 * What came back from a campaign that has gone out. Four numbers lead because
 * they are the four questions; the comparison says whether they are good for
 * this team; delivery says how many it reached and who on the list it left
 * out; the first day's curve says when people read; links say what they
 * wanted; reasons say why some left; and the follow-up line names the agent
 * acting on all of it. Rates are of delivered emails. Nothing has come back
 * in the first minutes, so until something does the page says that instead of
 * four zeros.
 */
export const ReportOverview = ({ agents, campaign, campaigns, counts, followUp, now, onOpenCampaign, report }: {
  agents: readonly NewsletterAgent[]
  campaign: NewsletterCampaign
  /** Every campaign of the team: the average this one is judged against, and its resends. */
  campaigns: readonly NewsletterCampaignSummary[]
  counts: NewsletterCampaignCounts
  followUp: NewsletterFollowUp
  now: number
  onOpenCampaign: (id: string) => void
  report: NewsletterCampaignReport
}) => {
  const { i18n, t } = useTranslation('commsNewsletter')
  const locale = i18n.language
  const average = averageRates(campaigns)
  const left = unsubscribedCount(counts)
  const delivered = newsletterDelivered(counts)
  const sentAt = campaign.completedAt ?? campaign.sentAt
  const nothingBackYet = counts.opened === 0 && counts.clicked === 0 && left === 0
    && sentAt !== null && now - new Date(sentAt).getTime() < DAY_MS
  const agentChoice = newsletterEffectiveAgent(campaign, followUp)
  const agent = agentChoice ? agents.find((row) => row.id === agentChoice.agentId) ?? null : null
  const resends = campaigns.filter((row) => row.resend?.of === campaign.id)
  const skipped = skippedReasons(report.skipped)
  const comparison = (value: number, baseline: number) => {
    const verdict = compareToAverage(value, baseline)
    return verdict === 'typical' ? t('report.typical', { average: formatPercent(baseline, locale) })
      : t(`report.${verdict}`, { average: formatPercent(baseline, locale) })
  }

  return (
    <>
      {nothingBackYet ? <Notice role="status" tone="info">{t('report.justSent')}</Notice> : (
        <StatGrid className="lg:grid-cols-4">
          <StatTile detail={comparison(openRate(counts), average.open)} label={t('outcomes.opened')}
            value={formatPercent(openRate(counts), locale)} />
          <StatTile detail={comparison(clickRate(counts), average.click)} label={t('outcomes.clicked')}
            value={formatPercent(clickRate(counts), locale)} />
          <StatTile
            detail={left > 0
              ? t('report.leftDetail', { all: counts.unsubscribedAll, fromList: counts.unsubscribedList })
              : t('report.nobodyLeft')}
            label={t('outcomes.unsubscribed')}
            tone={left > 0 ? 'warning' : 'default'}
            value={formatCount(left, locale)}
          />
          <StatTile detail={t('report.bouncedDetail', { rate: formatPercent(bounceRate(counts), locale) })}
            label={t('outcomes.bounced')} tone={bounceRate(counts) > 0.02 ? 'danger' : 'default'}
            value={formatCount(counts.bounced, locale)} />
        </StatGrid>
      )}
      {/* Totals of opens and clicks are not decisions; who it reached, and who on the list it did not, are. */}
      <KeyValueList
        items={[
          { label: t('report.delivered'), value: t('report.deliveredValue', { count: delivered, total: counts.recipients }) },
          ...(counts.failed > 0
            ? [{ label: t('report.failed'), value: t('report.failedValue', { count: counts.failed }) }] : []),
          ...(skipped.length > 0 ? [{
            label: t('report.leftOut'),
            value: t('report.leftOutValue', {
              count: skippedTotal(report.skipped),
              reasons: skipped.map(({ count, reason }) => t(`skipped.${reason}`, { count })).join(' · '),
            }),
          }] : []),
        ]}
        layout="grid"
      />
      {nothingBackYet ? null : (
        <Section description={t('report.firstDayHelp')} title={t('report.firstDay')}>
          <FirstDayChart firstDay={report.firstDay} />
        </Section>
      )}
      {report.links.length > 0 ? (
        <Section description={t('report.linksHelp')} title={t('report.links')}>
          <DataTable
            columns={[
              { header: t('report.link'), key: 'link', render: (link) => (
                <div className="min-w-0">
                  <div className="truncate font-medium">{link.label || link.url}</div>
                  {link.label ? <div className="truncate text-xs text-[color:var(--tx3)]">{link.url}</div> : null}
                </div>
              ) },
              { align: 'right', header: t('report.peopleClicked'), key: 'people',
                render: (link) => formatCount(link.clickedUnique, locale) },
              { align: 'right', header: t('report.totalClicks'), hideWhenNarrow: true, key: 'clicks',
                render: (link) => formatCount(link.clicksTotal, locale) },
            ]}
            expandable={false}
            label={t('report.links')}
            // The same address may be linked twice in one email; its place in the table is what tells them apart.
            rowKey={(link) => `${report.links.indexOf(link)}:${link.url}`}
            rows={report.links}
          />
        </Section>
      ) : null}
      {left > 0 ? (
        <Section description={t('report.reasonsHelp')} title={t('report.reasons')}>
          <KeyValueList
            items={REASONS.flatMap((reason) => {
              const count = report.unsubscribeReasons[reason] ?? 0
              return count > 0 ? [{ label: t(`reasons.${reason}`), value: formatCount(count, locale) }] : []
            })}
          />
        </Section>
      ) : null}
      <Section description={t('report.followUpHelp')} title={t('report.followUp')}>
        {agent ? (
          <p className="text-sm text-[color:var(--tx)]">
            {t('report.followUpLine', { name: agent.name })}{' '}
            {/* Where it was told about this campaign: its thread in the team's follow-up room, once it has been. */}
            {report.followUpConversation ? (
              <Link
                className="text-[color:var(--lnk)] hover:underline"
                to={`/channels/${encodeURIComponent(report.followUpConversation.channelId)}/threads/${
                  encodeURIComponent(report.followUpConversation.threadId)}`}
              >
                {t('report.openConversation', { name: agent.name })}
              </Link>
            ) : <span className="text-[color:var(--tx2)]">{t('report.notToldYet')}</span>}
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
                <button className="text-left text-[color:var(--lnk)] hover:underline" onClick={() => onOpenCampaign(resend.id)}
                  type="button">
                  {/* A resend left before its send is a draft like any other; it has no moment and no people yet. */}
                  {resend.sentAt && resend.counts
                    ? t('report.resendRow', { count: resend.counts.recipients, when: formatMoment(resend.sentAt, locale) })
                    : t('report.resendDraft', { name: resend.name })}
                </button>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </>
  )
}
