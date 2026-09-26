import {
  useConnectorUsage,
  useFileUsage,
  useMonthlyEstimate,
  useTokenSummary,
  useUsageByOutcome,
} from '../../../facades/usage/telemetry'
import type {
  ConnectorSummary,
  FileUsageSummary,
  OutcomeUsageSummary,
  TokenSummary,
} from '../../../facades/usage/types'
import { useTabParam } from '../../../navigation/useTabParam'
import { TabBar } from '../../primitives/TabBar'
import { DataTable, type DataTableColumn } from '../../shared/DataTable'
import { Section } from '../../shared/PageBody'
import { QueryState } from '../../shared/QueryState'
import { StatGrid, StatTile } from '../../shared/StatTile'
import { formatBytes, formatEstimate, formatTokens, formatUsd } from './usage-format'

// Advanced › Telemetry: the breakdowns behind Usage and limits, for the owner
// who needs to explain a number. Keys stay the ledger's own — a model name, a
// run id — because this is the one page that shows them.

const TOKEN_BY = ['model', 'provider', 'channel', 'run'] as const
type TokenBy = (typeof TOKEN_BY)[number]
const TOKEN_GROUP: Record<TokenBy, string> = {
  channel: 'channelId',
  model: 'model',
  provider: 'provider',
  run: 'runId',
}
const TOKEN_BY_ITEMS = [
  { label: 'Model', value: 'model' },
  { label: 'Provider', value: 'provider' },
  { label: 'Conversation', value: 'channel' },
  { label: 'Run', value: 'run' },
] as const

const CONNECTOR_BY = ['type', 'agent', 'channel', 'connector', 'operation'] as const
type ConnectorBy = (typeof CONNECTOR_BY)[number]
const CONNECTOR_GROUP: Record<ConnectorBy, string> = {
  agent: 'agentId',
  channel: 'channelId',
  connector: 'connectorId',
  operation: 'operation',
  type: 'connectorType',
}
const CONNECTOR_BY_ITEMS = [
  { label: 'Kind', value: 'type' },
  { label: 'Agent', value: 'agent' },
  { label: 'Conversation', value: 'channel' },
  { label: 'Connection', value: 'connector' },
  { label: 'Operation', value: 'operation' },
] as const

const OUTCOME_LABEL: Record<string, string> = {
  cancelled: 'Cancelled',
  completed: 'Completed',
  failed: 'Failed',
  running: 'Still running',
  unknown: 'No run recorded',
}

const FILE_OPERATION_LABEL: Record<string, string> = { download: 'Downloads', upload: 'Uploads' }

// A run or conversation id has no break in it; it may break anywhere rather
// than push its fixed-width column wider.
const keyCell = (key: string) => <span className="break-words font-mono text-xs">{key}</span>

// On a phone DataTable drops the columns marked `secondary`; what they said
// moves under the row's first cell, so a narrow screen loses no figure.
const phoneDetail = (text: string) => (
  <span className="mt-0.5 block text-xs text-[color:var(--tx3)] sm:hidden">{text}</span>
)

export const TokenTelemetrySection = ({ enabled }: { enabled: boolean }) => {
  const [by, setBy] = useTabParam('by', TOKEN_BY, 'model')
  const summary = useTokenSummary(TOKEN_GROUP[by], enabled)
  const estimate = useMonthlyEstimate(enabled)
  const data = summary.data
  const columns: DataTableColumn<TokenSummary['breakdowns'][number]>[] = [
    {
      header: TOKEN_BY_ITEMS.find((item) => item.value === by)?.label ?? 'Key',
      key: 'key',
      render: (row) => (
        <>
          {keyCell(row.key)}
          {phoneDetail(`${formatTokens(row.totalTokens)} tokens`)}
        </>
      ),
    },
    { align: 'right', header: 'Input', key: 'input', render: (row) => formatTokens(row.inputTokens), secondary: true, width: '8rem' },
    { align: 'right', header: 'Output', key: 'output', render: (row) => formatTokens(row.outputTokens), secondary: true, width: '8rem' },
    { align: 'right', header: 'Tokens', key: 'tokens', render: (row) => formatTokens(row.totalTokens), secondary: true, width: '8rem' },
    { align: 'right', header: 'Estimated cost', key: 'cost', render: formatEstimate, width: '10rem' },
  ]

  return (
    <Section title="Tokens">
      <QueryState errorLabel="Token usage could not be loaded." loadingLabel="Loading token usage…" query={summary}>
        {() => data ? (
          <div className="grid gap-3">
            <StatGrid className="lg:grid-cols-3">
              <StatTile
                detail={`${formatTokens(data.totalInputTokens)} in, ${formatTokens(data.totalOutputTokens)} out`}
                label="Tokens"
                value={formatTokens(data.totalTokens)}
              />
              <StatTile
                detail={data.totalUnpricedTokens > 0
                  ? `Leaves out ${formatTokens(data.totalUnpricedTokens)} tokens with no price`
                  : undefined}
                label="Estimated cost"
                value={formatUsd(data.totalEstimatedCost)}
              />
              <StatTile
                detail={estimate.data ? `Day ${estimate.data.daysElapsed} of ${estimate.data.daysInMonth}` : undefined}
                label="Estimated for the month"
                value={formatUsd(estimate.data?.projectedMonthlyCost ?? 0)}
              />
            </StatGrid>
            <TabBar ariaLabel="Break tokens down by" items={TOKEN_BY_ITEMS} onChange={setBy} role="radiogroup" value={by} />
            <DataTable
              columns={columns}
              empty="No tokens recorded yet."
              expandable={false}
              label="Tokens"
              layout="fixed"
              rowKey={(row) => row.key}
              rows={data.breakdowns}
            />
          </div>
        ) : null}
      </QueryState>
    </Section>
  )
}

export const OutcomeTelemetrySection = ({ enabled }: { enabled: boolean }) => {
  const outcomes = useUsageByOutcome(enabled)
  const columns: DataTableColumn<OutcomeUsageSummary['outcomes'][number]>[] = [
    {
      header: 'How the run ended',
      key: 'outcome',
      render: (row) => (
        <>
          {OUTCOME_LABEL[row.outcome] ?? row.outcome}
          {phoneDetail(`${formatTokens(row.runCount)} runs · ${formatTokens(row.totalTokens)} tokens`)}
        </>
      ),
    },
    { align: 'right', header: 'Runs', key: 'runs', render: (row) => formatTokens(row.runCount), secondary: true, width: '6rem' },
    { align: 'right', header: 'Tokens', key: 'tokens', render: (row) => formatTokens(row.totalTokens), secondary: true, width: '8rem' },
    { align: 'right', header: 'Estimated cost', key: 'cost', render: (row) => formatUsd(row.estimatedCost), width: '10rem' },
  ]
  return (
    <Section description="What runs spent, by how they ended — so spend on failed runs is visible." title="Spend by run outcome">
      <QueryState errorLabel="Spend by run outcome could not be loaded." loadingLabel="Loading…" query={outcomes}>
        {() => (
          <DataTable
            columns={columns}
            empty="No runs recorded yet."
            expandable={false}
            label="Spend by run outcome"
            layout="fixed"
            rowKey={(row) => row.outcome}
            rows={outcomes.data?.outcomes ?? []}
          />
        )}
      </QueryState>
    </Section>
  )
}

export const FileTelemetrySection = ({ enabled }: { enabled: boolean }) => {
  const files = useFileUsage(enabled)
  const data = files.data
  const columns: DataTableColumn<FileUsageSummary['breakdowns'][number]>[] = [
    { header: 'Transfers', key: 'key', render: (row) => FILE_OPERATION_LABEL[row.key] ?? row.key },
    { align: 'right', header: 'Events', key: 'events', render: (row) => formatTokens(row.events) },
    { align: 'right', header: 'Size', key: 'bytes', render: (row) => formatBytes(row.bytes) },
  ]
  return (
    <Section title="Files">
      <QueryState errorLabel="File usage could not be loaded." loadingLabel="Loading file usage…" query={files}>
        {() => data ? (
          <div className="grid gap-3">
            <StatGrid className="lg:grid-cols-4">
              <StatTile detail={`${formatTokens(data.currentAttachmentCount)} files`} label="Stored" value={formatBytes(data.currentStoredBytes)} />
              <StatTile label="Uploaded" value={formatBytes(data.uploadBytes)} />
              <StatTile label="Downloaded" value={formatBytes(data.downloadBytes)} />
              <StatTile detail={`${formatTokens(data.totalTransferEvents)} transfers`} label="Transferred" value={formatBytes(data.totalTransferBytes)} />
            </StatGrid>
            {data.breakdowns.length > 0 ? (
              <DataTable
                columns={columns}
                expandable={false}
                label="File transfers"
                rowKey={(row) => row.key}
                rows={data.breakdowns}
              />
            ) : null}
          </div>
        ) : null}
      </QueryState>
    </Section>
  )
}

export const ConnectorTelemetrySection = ({ enabled }: { enabled: boolean }) => {
  const [by, setBy] = useTabParam('connectorBy', CONNECTOR_BY, 'type')
  const connectors = useConnectorUsage(CONNECTOR_GROUP[by], enabled)
  const data = connectors.data
  const columns: DataTableColumn<ConnectorSummary['breakdowns'][number]>[] = [
    {
      header: CONNECTOR_BY_ITEMS.find((item) => item.value === by)?.label ?? 'Key',
      key: 'key',
      render: (row) => (
        <>
          {keyCell(row.key)}
          {phoneDetail(`${formatTokens(row.calls)} calls`)}
        </>
      ),
    },
    { align: 'right', header: 'Calls', key: 'calls', render: (row) => formatTokens(row.calls), secondary: true, width: '6rem' },
    { align: 'right', header: 'Estimated cost', key: 'cost', render: (row) => formatUsd(row.cost), width: '10rem' },
  ]
  return (
    <Section description="Calls agents made to connected services and tools." title="Connections">
      <QueryState errorLabel="Connection usage could not be loaded." loadingLabel="Loading connection usage…" query={connectors}>
        {() => data ? (
          <div className="grid gap-3">
            <StatGrid className="lg:grid-cols-2">
              <StatTile label="Calls" value={formatTokens(data.totalCalls)} />
              <StatTile label="Estimated cost" value={formatUsd(data.totalCost)} />
            </StatGrid>
            <TabBar ariaLabel="Break connection calls down by" items={CONNECTOR_BY_ITEMS} onChange={setBy} role="radiogroup" value={by} />
            <DataTable
              columns={columns}
              empty="No calls recorded yet."
              expandable={false}
              label="Connection calls"
              layout="fixed"
              rowKey={(row) => row.key}
              rows={data.breakdowns}
            />
          </div>
        ) : null}
      </QueryState>
    </Section>
  )
}
