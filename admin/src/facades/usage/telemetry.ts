import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useApiClient } from '../../providers/ApiClientProvider'
import { usageKeys } from './keys'
import type {
  ConnectorSummary,
  FileUsageSummary,
  MonthlyEstimate,
  OutcomeUsageSummary,
  TokenSummary,
} from './types'

// Advanced › Telemetry's reads: the breakdowns an owner opens when a number on
// Usage and limits needs explaining. Owner-only, like every ledger read, so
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
    queryFn: () =>
      apiClient.get(`/api/v1/billing-platform/ledger/connectors/summary?groupBy=${groupBy}`),
  })
}
