import { downloadAuthedPath } from '../../lib/uploads'
import { withQueryParams } from '../../lib/url'
import { usePagedList } from '../pagination/usePagedList'
import { useApiQuery } from '../shared/api-hooks'
import { auditLogKeys } from './keys'

export type AuditEntry = {
  action: string
  actorId: string
  actorType: string
  channelId: string | null
  createdAt: string
  id: string
  ipAddress: string | null
  metadata: Record<string, unknown> | null
  outcome: string
  projectId: string | null
  reason: string | null
  requestId: string
  resourceId: string | null
  resourceType: string
  teamId: string | null
  userAgent: string | null
}

/** `GET /api/v1/workflows/audit-log/verify`: the chain walk, and what it could not check. */
export type AuditVerification = {
  checkedCount: number
  /** No `id` when the break is in an entry the selected team's log does not hold. */
  firstBreak?: { id?: string; reason: string }
  unchainedCount: number
  valid: boolean
}

type AuditSummary = { entries: Array<{ count: number; key: string }>; groupBy: string }

export const useAuditLog = (params: Record<string, string | undefined>, enabled: boolean) =>
  usePagedList<AuditEntry>({
    enabled,
    params,
    path: '/api/v1/workflows/audit-log',
    preferenceKey: 'audit-log',
    queryKey: auditLogKeys.entries,
  })

export const useAuditEntry = (entryId: string | undefined, enabled: boolean) =>
  useApiQuery<AuditEntry>({
    enabled: enabled && Boolean(entryId),
    path: `/api/v1/workflows/audit-log/${encodeURIComponent(entryId ?? '')}`,
    placeholderData: undefined,
    queryKey: auditLogKeys.entry(entryId ?? ''),
  })

export const useAuditSummary = (groupBy: 'action' | 'actorId', enabled: boolean) =>
  useApiQuery<AuditSummary>({
    enabled,
    path: withQueryParams('/api/v1/workflows/audit-log/summary', { groupBy }),
    queryKey: auditLogKeys.summary(groupBy),
  })

export const useAuditVerification = (requested: boolean) =>
  useApiQuery<AuditVerification>({
    enabled: requested,
    gcTime: 0,
    path: '/api/v1/workflows/audit-log/verify',
    queryKey: auditLogKeys.verification,
    staleTime: 0,
  })

export const downloadAuditExport = (
  params: Record<string, string | undefined>,
  token: string | null,
  today: Date = new Date(),
): Promise<void> => {
  const day = [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, '0'),
    String(today.getDate()).padStart(2, '0'),
  ].join('-')
  return downloadAuthedPath(withQueryParams('/api/v1/workflows/audit-log/export', params), `audit-log-${day}.csv`, token)
}
