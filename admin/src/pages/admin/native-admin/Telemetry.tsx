import { useTranslation } from 'react-i18next'
import {
  useConnectorUsage, useFileUsage, useMonthlyEstimate, useTokenSummary, useUsageByOutcome,
} from '../../../facades/usage/telemetry'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { useTabParam } from '../../../navigation/useTabParam'
import {
  CONNECTOR_BY, CONNECTOR_GROUP, FILE_OPERATION_LABEL_KEY, OUTCOME_LABEL_KEY, TOKEN_BY, TOKEN_GROUP,
} from '../../../components/features/usage/telemetry-groups'
import { formatBytes, formatEstimate, formatTokens, formatUsd } from '../../../components/features/usage/usage-format'
import { AdminContent, useAdminList } from './AdminContent'

function useTokens(): AdminItem[] {
  const { t } = useTranslation('operations')
  const { state } = useAdminList()
  const [by, select] = useTabParam('by', TOKEN_BY, 'model')
  const summary = useTokenSummary(TOKEN_GROUP[by], true)
  const estimate = useMonthlyEstimate(true)
  const labels = {
    model: t('telemetry.details.group.model'), provider: t('telemetry.details.group.provider'),
    channel: t('telemetry.details.group.conversation'), run: t('telemetry.details.group.run'),
  }
  const rows: AdminItem[] = [{ id: 'by', kind: 'select', label: t('telemetry.details.breakTokensBy'),
    selected: by, choices: TOKEN_BY.map(id => ({ id, label: labels[id], run: () => select(id) })) }]
  const progress = state(summary, t('telemetry.tokenLoadFailed'), 'tokens-')
  if (progress) return [...rows, ...progress]
  const data = summary.data
  if (!data || summary.isPlaceholderData) return [...rows, { id: 'tokens-loading', kind: 'loading' }]
  const io = (input: number, output: number) =>
    t('telemetry.inputOutput', { input: formatTokens(input), output: formatTokens(output) })
  rows.push({ id: 'tokens', kind: 'row', label: t('telemetry.details.tokens'), meta: formatTokens(data.totalTokens),
    detail: io(data.totalInputTokens, data.totalOutputTokens) },
  { id: 'cost', kind: 'row', label: t('telemetry.estimatedCost'), meta: formatUsd(data.totalEstimatedCost),
    detail: data.totalUnpricedTokens ? t('telemetry.details.unpricedTokens', {
      count: data.totalUnpricedTokens, formattedCount: formatTokens(data.totalUnpricedTokens),
    }) : undefined })
  const month = estimate.data
  if (month) rows.push({ id: 'estimate', kind: 'row', label: t('telemetry.details.estimatedMonth'),
    detail: t('telemetry.dayOf', { day: month.daysElapsed, total: month.daysInMonth }),
    meta: formatUsd(month.projectedMonthlyCost) })
  else rows.push(...(state(estimate, t('telemetry.tokenLoadFailed'), 'estimate-') ?? []))
  if (data.breakdowns.length === 0) rows.push({ id: 'tokens-empty', kind: 'empty', label: t('telemetry.details.noTokens') })
  for (const row of data.breakdowns) {
    const total = t('telemetry.details.tokenCount', { count: row.totalTokens, formattedCount: formatTokens(row.totalTokens) })
    rows.push({ id: 'token-' + row.key, kind: 'row', label: row.key, meta: formatEstimate(row),
      detail: total + ' · ' + io(row.inputTokens, row.outputTokens) })
  }
  return rows
}

function useOutcomes(): AdminItem[] {
  const { t } = useTranslation('operations')
  const { state } = useAdminList()
  const query = useUsageByOutcome(true)
  const items: AdminItem[] = [{ id: 'outcomes', kind: 'row', label: t('telemetry.spendByOutcome'),
    detail: t('telemetry.details.outcomeDescription') }]
  const progress = state(query, t('telemetry.details.outcomeError'), 'outcomes-')
  if (progress) return [...items, ...progress]
  if (!query.data?.outcomes.length) items.push({ id: 'outcomes-empty', kind: 'empty', label: t('telemetry.details.noRuns') })
  for (const row of query.data?.outcomes ?? []) {
    const key = OUTCOME_LABEL_KEY[row.outcome]
    const runs = t('telemetry.details.runsCount', { count: row.runCount, formattedCount: formatTokens(row.runCount) })
    const tokens = t('telemetry.details.tokenCount', { count: row.totalTokens, formattedCount: formatTokens(row.totalTokens) })
    items.push({ id: 'outcome-' + row.outcome, kind: 'row', label: key ? t(key) : row.outcome,
      meta: formatUsd(row.estimatedCost), detail: runs + ' · ' + tokens })
  }
  return items
}

function useFiles(): AdminItem[] {
  const { t } = useTranslation('operations')
  const { state } = useAdminList()
  const files = useFileUsage(true)
  const items: AdminItem[] = [{ id: 'files', kind: 'row', label: t('telemetry.details.files') }]
  const progress = state(files, t('telemetry.fileLoadFailed'), 'files-')
  if (progress) return [...items, ...progress]
  const data = files.data
  if (!data) return items
  items.push(
    { id: 'stored', kind: 'row', label: t('telemetry.stored'), meta: formatBytes(data.currentStoredBytes),
      detail: t('telemetry.details.fileCount', {
        count: data.currentAttachmentCount, formattedCount: formatTokens(data.currentAttachmentCount),
      }) },
    { id: 'uploaded', kind: 'row', label: t('telemetry.uploaded'), meta: formatBytes(data.uploadBytes) },
    { id: 'downloaded', kind: 'row', label: t('telemetry.downloaded'), meta: formatBytes(data.downloadBytes) },
    { id: 'transfers', kind: 'row', label: t('telemetry.transfers'), meta: formatBytes(data.totalTransferBytes),
      detail: t('telemetry.details.transferCount', {
        count: data.totalTransferEvents, formattedCount: formatTokens(data.totalTransferEvents),
      }) },
  )
  for (const row of data.breakdowns) {
    const key = FILE_OPERATION_LABEL_KEY[row.key]
    items.push({ id: 'file-' + row.key, kind: 'row', label: key ? t(key) : row.key, meta: formatBytes(row.bytes),
      detail: t('telemetry.details.events') + ' · ' + formatTokens(row.events) })
  }
  return items
}

function useConnectors(): AdminItem[] {
  const { t } = useTranslation('operations')
  const { state } = useAdminList()
  const [by, select] = useTabParam('connectorBy', CONNECTOR_BY, 'type')
  const query = useConnectorUsage(CONNECTOR_GROUP[by], true)
  const labels = {
    type: t('telemetry.details.group.kind'), agent: t('telemetry.details.group.agent'),
    channel: t('telemetry.details.group.conversation'), connector: t('telemetry.details.group.connection'),
    operation: t('telemetry.details.group.operation'),
  }
  const items: AdminItem[] = [
    { id: 'connectors', kind: 'row', label: t('telemetry.details.connections'),
      detail: t('telemetry.details.connectorDescription') },
    { id: 'connectorBy', kind: 'select', label: t('telemetry.details.breakConnectionsBy'), selected: by,
      choices: CONNECTOR_BY.map(id => ({ id, label: labels[id], run: () => select(id) })) },
  ]
  const progress = state(query, t('telemetry.connectorLoadFailed'), 'connectors-')
  if (progress) return [...items, ...progress]
  const data = query.data
  if (!data || query.isPlaceholderData) return [...items, { id: 'connectors-loading', kind: 'loading' }]
  items.push({ id: 'calls', kind: 'row', label: t('telemetry.details.calls'), meta: formatTokens(data.totalCalls) },
    { id: 'connectorCost', kind: 'row', label: t('telemetry.estimatedCost'), meta: formatUsd(data.totalCost) })
  if (!data.breakdowns.length) items.push({ id: 'connectors-empty', kind: 'empty', label: t('telemetry.details.noCalls') })
  for (const row of data.breakdowns) {
    items.push({ id: 'connector-' + row.key, kind: 'row', label: row.key, meta: formatUsd(row.cost),
      detail: t('telemetry.details.callCount', { count: row.calls, formattedCount: formatTokens(row.calls) }) })
  }
  return items
}

export default function Telemetry({ publish }: AdminPublisher) {
  const { t } = useTranslation('operations')
  const items = [...useTokens(), ...useOutcomes(), ...useFiles(), ...useConnectors()]
  return <AdminContent title={t('telemetry.title')} items={items} publish={publish} />
}
