import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useApiClient } from '../../providers/ApiClientProvider'
import { usageKeys } from './keys'
import type {
  ConnectorSummary,
  FileUsageSummary,
  MonthlyEstimate,
  OutcomeUsageSummary,
  RunTimingRow,
  TokenSummary,
} from './types'

// Advanced › Telemetry's reads: the breakdowns an owner opens when a number on
// Usage and limits needs explaining. Organisation-management, like every ledger read, so
// each is gated on `enabled`.

/** The token ledger grouped by `model`, `provider`, `channelId` or `runId`. */
export const useTokenSummary = (groupBy: string, enabled: boolean) => {
  const apiClient = useApiClient()
  return useQuery<TokenSummary>({
    enabled,
    placeholderData: keepPreviousData,
    queryKey: usageKeys.tokenSummary(groupBy),
    queryFn: () => apiClient.get(`/api/v1/billing-platform/ledger/tokens/summary?groupBy=${groupBy}`),
  })
}

export const useMonthlyEstimate = (enabled: boolean) => {
  const apiClient = useApiClient()
  return useQuery<MonthlyEstimate>({
    enabled,
    queryKey: usageKeys.tokenEstimate,
    queryFn: () => apiClient.get('/api/v1/billing-platform/ledger/tokens/monthly-estimate'),
  })
}

export const useUsageByOutcome = (enabled: boolean) => {
  const apiClient = useApiClient()
  return useQuery<OutcomeUsageSummary>({
    enabled,
    queryKey: usageKeys.tokenByOutcome,
    queryFn: () => apiClient.get('/api/v1/billing-platform/ledger/tokens/by-outcome'),
  })
}

export const useFileUsage = (enabled: boolean) => {
  const apiClient = useApiClient()
  return useQuery<FileUsageSummary>({
    enabled,
    queryKey: usageKeys.fileSummary,
    queryFn: () => apiClient.get('/api/v1/billing-platform/ledger/files/summary'),
  })
}

/** Connector calls grouped by `connectorType`, `agentId`, `channelId`, `connectorId` or `operation`. */
export const useConnectorUsage = (groupBy: string, enabled: boolean) => {
  const apiClient = useApiClient()
  return useQuery<ConnectorSummary>({
    enabled,
    placeholderData: keepPreviousData,
    queryKey: usageKeys.connectorSummary(groupBy),
    queryFn: () => apiClient.get(`/api/v1/billing-platform/ledger/connectors/summary?groupBy=${groupBy}`),
  })
}

/**
 * One run's timing record for the Run details Timing section: null until the
 * run has ended, because the worker records it at the terminal state.
 * Organisation-management, like every runs/timing read, so gated on `enabled`.
 */
export const useRunTiming = (runId: string, enabled: boolean) => {
  const apiClient = useApiClient()
  return useQuery<RunTimingRow | null>({
    enabled,
    queryKey: usageKeys.runTiming(runId),
    queryFn: async () => {
      const page = await apiClient.get<{ runs: RunTimingRow[] }>(
        `/api/v1/billing-platform/ledger/runs/timing?runId=${encodeURIComponent(runId)}&limit=1`,
      )
      return page.runs[0] ?? null
    },
  })
}
