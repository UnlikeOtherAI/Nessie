import { Link } from 'react-router-dom'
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
import { formatEstimate, formatTokens, formatUsd } from './usage-format'

const USAGE_BY: readonly LocalUsageBy[] = ['team', 'agent', 'person']
const USAGE_PERIODS: readonly LocalUsagePeriod[] = ['week', 'month', 'year']

const BY_ITEMS = [
  { label: 'Teams', value: 'team' },
  { label: 'Agents', value: 'agent' },
  { label: 'People', value: 'person' },
] as const

const PERIOD_ITEMS = [
  { label: 'This week', value: 'week' },
  { label: 'This month', value: 'month' },
  { label: 'This year', value: 'year' },
] as const

const PERIOD_PHRASE: Record<LocalUsagePeriod, string> = {
  month: 'this month',
  week: 'this week',
  year: 'this year',
}

// A row with no single name says what it gathers, in words.
const UNNAMED: Record<LocalUsageBy, Record<Exclude<LocalUsageRow['kind'], 'named'>, string>> = {
  agent: {
    private_agents: 'Other people’s private agents',
    removed: 'Agents since removed',
    unattributed: 'No agent (system work)',
  },
  person: {
    private_agents: 'Other people’s private agents',
    removed: 'People no longer here',
    unattributed: 'No person (automations and system work)',
  },
  team: {
    private_agents: 'Other people’s private agents',
    removed: 'Teams since removed',
    unattributed: 'No team (system work)',
  },
}

// Where a named row opens: its own page, so "which agent is this" is one tap.
const ROW_HREF: Record<LocalUsageBy, ((id: string) => string) | null> = {
  agent: (id) => `/admin/agents/${id}`,
  person: null,
  team: (id) => `/admin/teams/${id}`,
}

const rowKey = (row: LocalUsageRow): string => row.id ?? `unnamed:${row.kind}`

const NameCell = ({ by, row }: { by: LocalUsageBy; row: LocalUsageRow }) => {
  if (row.kind !== 'named' || !row.id || !row.name) {
    const label = row.kind === 'named' ? 'Unnamed' : UNNAMED[by][row.kind]
    return (
      <div className="grid gap-0.5">
        <span className="text-[color:var(--tx2)]">
          {label}
          {row.kind === 'private_agents' && row.count ? ` (${row.count})` : ''}
        </span>
        {row.kind === 'private_agents' ? (
          <span className="text-xs text-[color:var(--tx3)]">Their names stay with the people who own them.</span>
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
  const [by, setBy] = useTabParam('by', USAGE_BY, 'team')
  const [period, setPeriod] = useTabParam('period', USAGE_PERIODS, 'month')
  const usage = useLocalUsage(by, period, enabled)
  const data = usage.data

  const columns: DataTableColumn<LocalUsageRow>[] = [
    {
      header: by === 'team' ? 'Team' : by === 'agent' ? 'Agent' : 'Person',
      key: 'name',
      render: (row) => (
        <>
          <NameCell by={by} row={row} />
          {/* The Tokens column is dropped on a phone; its figure moves here. */}
          <span className="mt-0.5 block text-xs text-[color:var(--tx3)] sm:hidden">
            {formatTokens(row.totalTokens)} tokens
          </span>
        </>
      ),
    },
    {
      align: 'right',
      header: 'Tokens',
      key: 'tokens',
      render: (row) => formatTokens(row.totalTokens),
      secondary: true,
      width: '8rem',
    },
    {
      align: 'right',
      header: 'Estimated cost',
      key: 'cost',
      render: formatEstimate,
      width: '10rem',
    },
  ]

  return (
    <Section
      description={(
        <>
          What your agents and people used, from Nessie’s own records. Costs are estimates at the
          prices on <Link className="text-[color:var(--lnk)] hover:underline" to="/admin/advanced/pricing">Model pricing</Link>;
          your credits are on <Link className="text-[color:var(--lnk)] hover:underline" to="/admin/billing">Credits and billing</Link>.
        </>
      )}
      title="Usage"
    >
      <div className="flex flex-wrap items-center gap-2">
        <TabBar
          ariaLabel="Break usage down by"
          items={BY_ITEMS}
          onChange={setBy}
          role="radiogroup"
          value={by}
        />
        <TabBar
          ariaLabel="Period"
          items={PERIOD_ITEMS}
          onChange={setPeriod}
          role="radiogroup"
          value={period}
        />
      </div>
      <QueryState
        errorLabel="Usage could not be loaded."
        loadingLabel="Loading usage…"
        query={usage}
      >
        {() => data ? (
          <div className="grid gap-3">
            <p className="text-sm text-[color:var(--tx2)]">
              {formatTokens(data.totalTokens)} tokens and an estimated {formatUsd(data.estimatedCost)}{' '}
              {PERIOD_PHRASE[data.period]}.
            </p>
            {data.unpricedTokens > 0 ? (
              <Notice tone="warning">
                {formatTokens(data.unpricedTokens)} tokens have no known price, so the estimate
                leaves them out.{' '}
                <Link className="font-semibold underline" to="/admin/advanced/pricing">
                  Set a price on Model pricing
                </Link>
                .
              </Notice>
            ) : null}
            <DataTable
              columns={columns}
              empty={`Nothing was used ${PERIOD_PHRASE[period]} yet.`}
              expandable={false}
              label="Usage"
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
