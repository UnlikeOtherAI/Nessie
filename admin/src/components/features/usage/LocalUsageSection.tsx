import { Link } from 'react-router-dom'
import { Trans, useTranslation } from 'react-i18next'
import type {
  LocalUsageBy,
  LocalUsagePeriod,
  LocalUsageRow,
} from '@nessie/schemas'
import { useLocalUsage } from '../../../facades/usage/hooks'
import { useTabParam } from '../../../navigation/useTabParam'
import { Notice } from '../../primitives/Notice'
import { TabBar } from '../../primitives/TabBar'
import { DataTable, type DataTableColumn } from '../../shared/DataTable'
import { Section } from '../../shared/PageBody'
import { QueryState } from '../../shared/QueryState'
import { cacheReadShare, formatCacheShare, formatEstimate, formatTokens, formatUsd } from './usage-format'

const USAGE_BY: readonly LocalUsageBy[] = ['team', 'agent', 'person']
const USAGE_PERIODS: readonly LocalUsagePeriod[] = ['week', 'month', 'year']

// Where a named row opens: its own page, so "which agent is this" is one tap.
const ROW_HREF: Record<LocalUsageBy, ((id: string) => string) | null> = {
  agent: (id) => `/admin/agents/${id}`,
  person: null,
  team: (id) => `/admin/teams/${id}`,
}

const rowKey = (row: LocalUsageRow): string => row.id ?? `unnamed:${row.kind}`

const NameCell = ({ by, row }: { by: LocalUsageBy; row: LocalUsageRow }) => {
  const { t } = useTranslation('operations')
  if (row.kind !== 'named' || !row.id || !row.name) {
    const label = row.kind === 'named'
      ? t('telemetry.localUsage.unnamed')
      : t(`telemetry.localUsage.rows.${by}.${row.kind}`)
    return (
      <div className="grid gap-0.5">
        <span className="text-[color:var(--tx2)]">
          {label}
          {row.kind === 'private_agents' && row.count
            ? t('telemetry.localUsage.privateAgentsCount', { count: formatTokens(row.count) })
            : ''}
        </span>
        {row.kind === 'private_agents' ? (
          <span className="text-xs text-[color:var(--tx3)]">{t('telemetry.localUsage.privateNames')}</span>
        ) : null}
      </div>
    )
  }
  const href = ROW_HREF[by]?.(row.id)
  return href ? (
    <Link className="text-[color:var(--lnk)] hover:underline" to={href}>{row.name}</Link>
  ) : (
    <span>{row.name}</span>
  )
}

/**
 * Admin › Usage and limits › Usage: what the organisation's teams, agents and
 * people used this week, month or year, from Nessie's own records. The cost is
 * an estimate at the prices on Model pricing — never the billing service's
 * credits, which Credits and billing shows and this page never does.
 */
export const LocalUsageSection = ({ enabled }: { enabled: boolean }) => {
  const { t } = useTranslation('operations')
  const [by, setBy] = useTabParam('by', USAGE_BY, 'team')
  const [period, setPeriod] = useTabParam('period', USAGE_PERIODS, 'month')
  const usage = useLocalUsage(by, period, enabled)
  const data = usage.data
  const byItems = USAGE_BY.map((value) => ({
    label: t(`telemetry.localUsage.by.${value}`),
    value,
  }))
  const periodItems = USAGE_PERIODS.map((value) => ({
    label: t(`telemetry.localUsage.period.${value}`),
    value,
  }))

  const columns: DataTableColumn<LocalUsageRow>[] = [
    {
      header: t(`telemetry.localUsage.by.singular.${by}`),
      key: 'name',
      render: (row) => (
        <>
          <NameCell by={by} row={row} />
          {/* The Tokens column is dropped on a phone; its figure moves here. */}
          <span className="mt-0.5 block text-xs text-[color:var(--tx3)] sm:hidden">
            {t('telemetry.localUsage.tokensCount', { count: formatTokens(row.totalTokens) })}
          </span>
        </>
      ),
    },
    {
      align: 'right',
      header: t('telemetry.totalTokens'),
      key: 'tokens',
      render: (row) => formatTokens(row.totalTokens),
      secondary: true,
      width: '8rem',
    },
    {
      align: 'right',
      header: t('telemetry.localUsage.fromCache'),
      key: 'cache',
      render: formatCacheShare,
      secondary: true,
      width: '8rem',
    },
    {
      align: 'right',
      header: t('telemetry.estimatedCost'),
      key: 'cost',
      render: formatEstimate,
      width: '10rem',
    },
  ]

  return (
    <Section
      description={(
        <Trans
          components={{
            billing: <Link className="text-[color:var(--lnk)] hover:underline" to="/admin/billing" />,
            modelPricing: <Link className="text-[color:var(--lnk)] hover:underline" to="/admin/advanced/pricing" />,
          }}
          i18nKey="telemetry.localUsage.description"
          ns="operations"
        />
      )}
      title={t('telemetry.localUsage.title')}
    >
      <div className="flex flex-wrap items-center gap-2">
        <TabBar
          ariaLabel={t('telemetry.localUsage.breakdownBy')}
          items={byItems}
          onChange={setBy}
          role="radiogroup"
          touchTarget
          value={by}
        />
        <TabBar
          ariaLabel={t('telemetry.localUsage.periodLabel')}
          items={periodItems}
          onChange={setPeriod}
          role="radiogroup"
          touchTarget
          value={period}
        />
      </div>
      <QueryState
        errorLabel={t('telemetry.localUsage.loadFailed')}
        loadingLabel={t('telemetry.localUsage.loading')}
        query={usage}
      >
        {() => data ? (
          <div className="grid gap-3">
            <p className="text-sm text-[color:var(--tx2)]">
              {t('telemetry.localUsage.totalDescription', {
                tokens: formatTokens(data.totalTokens),
                amount: formatUsd(data.estimatedCost),
                period: t(`telemetry.localUsage.periodPhrase.${data.period}`),
              })}
            </p>
            {cacheReadShare(data) === null ? null : (
              <p className="text-sm text-[color:var(--tx2)]">
                {t('telemetry.localUsage.cacheDescription', {
                  share: formatCacheShare(data),
                  tokens: formatTokens(data.cacheReadTokens),
                })}
              </p>
            )}
            {data.unpricedTokens > 0 ? (
              <Notice tone="warning">
                {t('telemetry.localUsage.unpricedNotice', { count: formatTokens(data.unpricedTokens) })}{' '}
                <Link className="font-semibold underline" to="/admin/advanced/pricing">
                  {t('telemetry.localUsage.setPrice')}
                </Link>
                .
              </Notice>
            ) : null}
            <DataTable
              columns={columns}
              empty={t('telemetry.localUsage.empty', {
                period: t(`telemetry.localUsage.periodPhrase.${period}`),
              })}
              expandable={false}
              label={t('telemetry.localUsage.title')}
              // Fixed widths for the figures: the name takes the rest and
              // wraps, where an auto table grew past a phone's width.
              layout="fixed"
              rowKey={rowKey}
              rows={data.rows}
            />
          </div>
        ) : null}
      </QueryState>
    </Section>
  )
}
