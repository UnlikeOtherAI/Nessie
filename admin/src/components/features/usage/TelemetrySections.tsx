import { useTranslation } from 'react-i18next'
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
const CONNECTOR_BY = ['type', 'agent', 'channel', 'connector', 'operation'] as const
type ConnectorBy = (typeof CONNECTOR_BY)[number]
const CONNECTOR_GROUP: Record<ConnectorBy, string> = {
  agent: 'agentId',
  channel: 'channelId',
  connector: 'connectorId',
  operation: 'operation',
  type: 'connectorType',
}
const OUTCOME_LABEL_KEY: Record<string, string> = {
  cancelled: 'telemetry.outcome.cancelled',
  completed: 'telemetry.outcome.completed',
  failed: 'telemetry.outcome.failed',
  running: 'telemetry.details.outcomeStillRunning',
  unknown: 'telemetry.details.outcomeNoRun',
}

const FILE_OPERATION_LABEL_KEY: Record<string, string> = {
  download: 'telemetry.details.downloads',
  upload: 'telemetry.details.uploads',
}

// A run or conversation id has no break in it; it may break anywhere rather
// than push its fixed-width column wider.
const keyCell = (key: string) => <span className="break-words font-mono text-xs">{key}</span>

// On a phone DataTable drops the columns marked `secondary`; what they said
// moves under the row's first cell, so a narrow screen loses no figure.
const phoneDetail = (text: string) => (
  <span className="mt-0.5 block text-xs text-[color:var(--tx3)] sm:hidden">{text}</span>
)

export const TokenTelemetrySection = ({ enabled }: { enabled: boolean }) => {
  const { t } = useTranslation('operations')
  const [by, setBy] = useTabParam('by', TOKEN_BY, 'model')
  const summary = useTokenSummary(TOKEN_GROUP[by], enabled)
  const estimate = useMonthlyEstimate(enabled)
  const data = summary.data
  const byItems = [
    { label: t('telemetry.details.group.model'), value: 'model' },
    { label: t('telemetry.details.group.provider'), value: 'provider' },
    { label: t('telemetry.details.group.conversation'), value: 'channel' },
    { label: t('telemetry.details.group.run'), value: 'run' },
  ] as const
  const columns: DataTableColumn<TokenSummary['breakdowns'][number]>[] = [
    {
      header: byItems.find((item) => item.value === by)?.label ?? t('telemetry.details.key'),
      key: 'key',
      render: (row) => (
        <>
          {keyCell(row.key)}
          {phoneDetail(t('telemetry.details.tokenCount', {
            count: row.totalTokens, formattedCount: formatTokens(row.totalTokens),
          }))}
        </>
      ),
    },
    { align: 'right', header: t('telemetry.details.input'), key: 'input', render: (row) => formatTokens(row.inputTokens), secondary: true, width: '8rem' },
    { align: 'right', header: t('telemetry.details.output'), key: 'output', render: (row) => formatTokens(row.outputTokens), secondary: true, width: '8rem' },
    { align: 'right', header: t('telemetry.details.tokens'), key: 'tokens', render: (row) => formatTokens(row.totalTokens), secondary: true, width: '8rem' },
    { align: 'right', header: t('telemetry.estimatedCost'), key: 'cost', render: formatEstimate, width: '10rem' },
  ]

  return (
    <Section title={t('telemetry.details.tokens')}>
      <QueryState errorLabel={t('telemetry.tokenLoadFailed')} loadingLabel={t('telemetry.tokenLoading')} query={summary}>
        {() => data ? (
          <div className="grid gap-3">
            <StatGrid className="lg:grid-cols-3">
              <StatTile
                detail={t('telemetry.inputOutput', {
                  input: formatTokens(data.totalInputTokens), output: formatTokens(data.totalOutputTokens),
                })}
                label={t('telemetry.details.tokens')}
                value={formatTokens(data.totalTokens)}
              />
              <StatTile
                detail={data.totalUnpricedTokens > 0
                  ? t('telemetry.details.unpricedTokens', {
                    count: data.totalUnpricedTokens,
                    formattedCount: formatTokens(data.totalUnpricedTokens),
                  })
                  : undefined}
                label={t('telemetry.estimatedCost')}
                value={formatUsd(data.totalEstimatedCost)}
              />
              <StatTile
                detail={estimate.data
                  ? t('telemetry.dayOf', { day: estimate.data.daysElapsed, total: estimate.data.daysInMonth })
                  : undefined}
                label={t('telemetry.details.estimatedMonth')}
                value={formatUsd(estimate.data?.projectedMonthlyCost ?? 0)}
              />
            </StatGrid>
            <TabBar ariaLabel={t('telemetry.details.breakTokensBy')} items={byItems} onChange={setBy} role="radiogroup" value={by} />
            <DataTable
              columns={columns}
              empty={t('telemetry.details.noTokens')}
              expandable={false}
              label={t('telemetry.details.tokens')}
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
  const { t } = useTranslation('operations')
  const outcomes = useUsageByOutcome(enabled)
  const columns: DataTableColumn<OutcomeUsageSummary['outcomes'][number]>[] = [
    {
      header: t('telemetry.details.howRunEnded'),
      key: 'outcome',
      render: (row) => {
        const labelKey = OUTCOME_LABEL_KEY[row.outcome]
        return <>
          {labelKey ? t(labelKey) : row.outcome}
          {phoneDetail(`${t('telemetry.details.runsCount', {
            count: row.runCount, formattedCount: formatTokens(row.runCount),
          })} · ${t('telemetry.details.tokenCount', {
            count: row.totalTokens, formattedCount: formatTokens(row.totalTokens),
          })}`)}
        </>
      },
    },
    { align: 'right', header: t('telemetry.details.runs'), key: 'runs', render: (row) => formatTokens(row.runCount), secondary: true, width: '6rem' },
    { align: 'right', header: t('telemetry.details.tokens'), key: 'tokens', render: (row) => formatTokens(row.totalTokens), secondary: true, width: '8rem' },
    { align: 'right', header: t('telemetry.estimatedCost'), key: 'cost', render: (row) => formatUsd(row.estimatedCost), width: '10rem' },
  ]
  return (
    <Section description={t('telemetry.details.outcomeDescription')} title={t('telemetry.spendByOutcome')}>
      <QueryState errorLabel={t('telemetry.details.outcomeError')} loadingLabel={t('telemetry.details.loading')} query={outcomes}>
        {() => (
          <DataTable
            columns={columns}
            empty={t('telemetry.details.noRuns')}
            expandable={false}
            label={t('telemetry.spendByOutcome')}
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
  const { t } = useTranslation('operations')
  const files = useFileUsage(enabled)
  const data = files.data
  const columns: DataTableColumn<FileUsageSummary['breakdowns'][number]>[] = [
    {
      header: t('telemetry.transfers'),
      key: 'key',
      render: (row) => {
        const labelKey = FILE_OPERATION_LABEL_KEY[row.key]
        return labelKey ? t(labelKey) : row.key
      },
    },
    { align: 'right', header: t('telemetry.details.events'), key: 'events', render: (row) => formatTokens(row.events) },
    { align: 'right', header: t('telemetry.details.size'), key: 'bytes', render: (row) => formatBytes(row.bytes) },
  ]
  return (
    <Section title={t('telemetry.details.files')}>
      <QueryState errorLabel={t('telemetry.fileLoadFailed')} loadingLabel={t('telemetry.fileLoading')} query={files}>
        {() => data ? (
          <div className="grid gap-3">
            <StatGrid className="lg:grid-cols-4">
              <StatTile detail={t('telemetry.details.fileCount', {
                count: data.currentAttachmentCount,
                formattedCount: formatTokens(data.currentAttachmentCount),
              })} label={t('telemetry.stored')} value={formatBytes(data.currentStoredBytes)} />
              <StatTile label={t('telemetry.uploaded')} value={formatBytes(data.uploadBytes)} />
              <StatTile label={t('telemetry.downloaded')} value={formatBytes(data.downloadBytes)} />
              <StatTile detail={t('telemetry.details.transferCount', {
                count: data.totalTransferEvents,
                formattedCount: formatTokens(data.totalTransferEvents),
              })} label={t('telemetry.transfers')} value={formatBytes(data.totalTransferBytes)} />
            </StatGrid>
            {data.breakdowns.length > 0 ? (
              <DataTable
                columns={columns}
                expandable={false}
                label={t('telemetry.details.fileTransfers')}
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
  const { t } = useTranslation('operations')
  const [by, setBy] = useTabParam('connectorBy', CONNECTOR_BY, 'type')
  const connectors = useConnectorUsage(CONNECTOR_GROUP[by], enabled)
  const data = connectors.data
  const byItems = [
    { label: t('telemetry.details.group.kind'), value: 'type' },
    { label: t('telemetry.details.group.agent'), value: 'agent' },
    { label: t('telemetry.details.group.conversation'), value: 'channel' },
    { label: t('telemetry.details.group.connection'), value: 'connector' },
    { label: t('telemetry.details.group.operation'), value: 'operation' },
  ] as const
  const columns: DataTableColumn<ConnectorSummary['breakdowns'][number]>[] = [
    {
      header: byItems.find((item) => item.value === by)?.label ?? t('telemetry.details.key'),
      key: 'key',
      render: (row) => (
        <>
          {keyCell(row.key)}
          {phoneDetail(t('telemetry.details.callCount', {
            count: row.calls, formattedCount: formatTokens(row.calls),
          }))}
        </>
      ),
    },
    { align: 'right', header: t('telemetry.details.calls'), key: 'calls', render: (row) => formatTokens(row.calls), secondary: true, width: '6rem' },
    { align: 'right', header: t('telemetry.estimatedCost'), key: 'cost', render: (row) => formatUsd(row.cost), width: '10rem' },
  ]
  return (
    <Section description={t('telemetry.details.connectorDescription')} title={t('telemetry.details.connections')}>
      <QueryState errorLabel={t('telemetry.connectorLoadFailed')} loadingLabel={t('telemetry.connectorLoading')} query={connectors}>
        {() => data ? (
          <div className="grid gap-3">
            <StatGrid className="lg:grid-cols-2">
              <StatTile label={t('telemetry.details.calls')} value={formatTokens(data.totalCalls)} />
              <StatTile label={t('telemetry.estimatedCost')} value={formatUsd(data.totalCost)} />
            </StatGrid>
            <TabBar ariaLabel={t('telemetry.details.breakConnectionsBy')} items={byItems} onChange={setBy} role="radiogroup" value={by} />
            <DataTable
              columns={columns}
              empty={t('telemetry.details.noCalls')}
              expandable={false}
              label={t('telemetry.details.connectionCalls')}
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
