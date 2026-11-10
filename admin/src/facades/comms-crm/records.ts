import { useEffect, useRef, useState } from 'react'
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import {
  CrmDirectorySchema,
  CrmObjectSchema,
  CrmRecordDetailSchema,
  CrmMutationResultSchema,
  type CrmRecordKind,
  type CrmMutationResult,
} from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useOptionalAuthSession } from '../../providers/AuthSessionProvider'
import { usePagedList } from '../pagination/usePagedList'
import { commsCrmKeys, sameRecordAtAnyRevision } from './keys'
import { commsContactKeys } from '../comms-contacts/keys'
import { customerCommsKeys } from '../comms/keys'

export type CrmScope = {
  kind: CrmRecordKind
  teamId: string
  provider: 'deepcrm' | 'hubspot'
  objectId?: string
  authorityId?: string
  authorityVersion?: string
}
export const crmScopeBase = (scope: CrmScope) =>
  `/api/comms/crm-records/${scope.kind}/${scope.provider}/${encodeURIComponent(scope.teamId)}${scope.objectId ? `/objects/${encodeURIComponent(scope.objectId)}` : ''}`
export const crmRecordPath = (scope: CrmScope, id: string) =>
  scope.kind === 'objects' && scope.objectId
    ? `/comms/records/${scope.provider}/${encodeURIComponent(scope.teamId)}/${encodeURIComponent(scope.objectId)}/${encodeURIComponent(id)}`
    : `/comms/${scope.kind === 'businesses' ? 'businesses' : 'customers'}/${scope.provider}/${encodeURIComponent(scope.teamId)}/${encodeURIComponent(id)}`
export const crmFieldsPath = (kind: CrmRecordKind, teamId = '', objectId = '') => {
  const params = new URLSearchParams()
  if (teamId) params.set('team', teamId)
  if (objectId) params.set('object', objectId)
  return `/comms/fields/${kind}${params.size ? `?${params}` : ''}`
}
export const useCrmIdentity = () => {
  const me = useOptionalAuthSession()?.me
  return `${me?.user.id ?? ''}:${me?.context.organizationId ?? ''}:${me?.context.teamId ?? ''}`
}

export const useCrmRecordSchema = (scope: CrmScope | null) => {
  const api = useApiClient()
  const identity = useCrmIdentity()
  return useQuery({
    queryKey: commsCrmKeys.recordFields(
      identity,
      scope?.kind,
      scope?.provider,
      scope?.teamId,
      scope?.objectId,
      scope?.authorityId,
      scope?.authorityVersion,
    ),
    enabled: Boolean(scope),
    placeholderData: undefined,
    queryFn: async () => CrmObjectSchema.parse(await api.get(`${crmScopeBase(scope!)}/schema`)),
  })
}
/**
 * The schemas behind a directory's rows, one query per distinct scope and
 * shared with `useCrmRecordSchema` through the same key, so a table can read
 * an option's label rather than print its key.
 */
export const useCrmRecordSchemas = (scopes: CrmScope[]) => {
  const api = useApiClient()
  const identity = useCrmIdentity()
  return useQueries({
    queries: scopes.map((scope) => ({
      queryKey: commsCrmKeys.recordFields(
        identity, scope.kind, scope.provider, scope.teamId, scope.objectId, scope.authorityId, scope.authorityVersion,
      ),
      queryFn: async () => CrmObjectSchema.parse(await api.get(`${crmScopeBase(scope)}/schema`)),
    })),
  })
}
/**
 * One record and its fields, read at the CRM's current revision. A write
 * moves the revision on; while the new revision is read, the same person's
 * read of the same record at the previous one stays on screen, so a form that
 * saves as it changes is not taken away under the person typing in it.
 * Anything else that differs — who is reading, the team, the CRM, the
 * record — starts from nothing.
 */
export const useCrmRecordDetail = (scope: CrmScope | null, id: string, includeDeleted = false) => {
  const api = useApiClient()
  const identity = useCrmIdentity()
  const queryKey = commsCrmKeys.recordDetailView(
    includeDeleted,
    identity,
    scope?.kind,
    scope?.provider,
    scope?.teamId,
    id,
    scope?.objectId,
    scope?.authorityId,
    scope?.authorityVersion,
  )
  return useQuery({
    queryKey,
    enabled: Boolean(scope && id),
    placeholderData: (previous, previousQuery) =>
      scope?.authorityId && previousQuery && sameRecordAtAnyRevision(previousQuery.queryKey, queryKey)
        ? previous : undefined,
    queryFn: async () =>
      CrmRecordDetailSchema.parse(
        await api.get(`${crmScopeBase(scope!)}/records/${encodeURIComponent(id)}${includeDeleted ? '?includeDeleted=true' : ''}`),
      ),
  })
}
export const useCrmDirectory = (
  kind: CrmRecordKind,
  teamId: string,
  query: string,
  objectId?: string,
  options?: { prefix?: string; enabled?: boolean; scope?: string; role?: string; recordState?: 'active' | 'deleted' },
) => {
  const identity = useCrmIdentity()
  return usePagedList({ preferenceKey: `crm-directory:${kind}:${objectId ?? ''}:${options?.prefix ?? ''}`,
    backward: 'trail',
    enabled: options?.enabled ?? true,
    paramPrefix: options?.prefix,
    scope: options?.scope,
    items: (data) => data.records,
    meta: (data) => ({
      hasMore: Boolean(teamId && data.nextCursor),
      nextCursor: data.nextCursor,
      prevCursor: null,
    }),
    params: {
      teamId: teamId || undefined,
      query: query || undefined,
      objectId,
      role: options?.role,
      recordState: options?.recordState,
    },
    path: `/api/comms/crm-records/${kind}`,
    queryKey: commsCrmKeys.recordDirectory(identity, kind),
    schema: CrmDirectorySchema,
  })
}

/** Challenges never count as saved and mutations never retry themselves. */
export const useCrmAction = (
  scope: CrmScope,
  onDone: (result: Extract<CrmMutationResult, { state: 'done' }>) => void,
  options?: { basePath?: string; continuationPath?: string; recovered?: CrmMutationResult | null;
    onRefused?: (failure: ApiClientError) => void },
) => {
  const api = useApiClient()
  const queryClient = useQueryClient()
  const identity = useCrmIdentity()
  const fence = `${identity}:${scope.provider}:${scope.teamId}:${scope.objectId ?? ''}:${scope.authorityId ?? ''}:${scope.authorityVersion ?? ''}`
  const live = useRef({ fence, mounted: true })
  live.current.fence = fence
  useEffect(() => {
    const state = live.current
    state.mounted = true
    return () => {
      state.mounted = false
    }
  }, [])
  const [result, setResult] = useState<CrmMutationResult | null>(null)
  const resultFence = useRef(fence)
  const [error, setError] = useState('')
  const running = useRef(false)
  const [processing, setProcessing] = useState(false)
  const mutation = useMutation({
    retry: false,
    onError: () => undefined,
    mutationFn: async (input: { method: 'post' | 'put' | 'patch'; path: string; body: unknown }) =>
      CrmMutationResultSchema.parse(
        await api[input.method](
          `${options?.basePath ?? crmScopeBase(scope)}${input.path}`,
          input.body,
        ),
      ),
  })
  const refresh = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: commsCrmKeys.all }),
    queryClient.invalidateQueries({ queryKey: commsContactKeys.all }),
    queryClient.invalidateQueries({ queryKey: customerCommsKeys.overview }),
    queryClient.invalidateQueries({ queryKey: customerCommsKeys.all }),
  ])
  /** The outcome, or null when the write was refused, skipped, or landed after its surface left. */
  const run = async (input: Parameters<typeof mutation.mutateAsync>[0]): Promise<CrmMutationResult | null> => {
    if (running.current) return null
    running.current = true
    resultFence.current = fence
    setProcessing(true)
    setError('')
    setResult(null)
    try {
      const outcome = await mutation.mutateAsync(input)
      const changed = outcome.state === 'done' || outcome.state === 'partial'
      if (!live.current.mounted || live.current.fence !== fence) {
        // A write that lands after its surface closed still refreshes what it changed.
        if (changed) void refresh()
        return null
      }
      setResult(outcome)
      if (outcome.state === 'done') onDone(outcome)
      if (changed) await refresh()
      return outcome
    } catch (failure) {
      if (live.current.mounted && live.current.fence === fence) {
        setError(failure instanceof ApiClientError ? (failure.code ?? 'failed') : 'failed')
        if (failure instanceof ApiClientError) options?.onRefused?.(failure)
        await queryClient.invalidateQueries({ queryKey: commsCrmKeys.all })
      }
      return null
    } finally {
      running.current = false
      if (live.current.mounted && live.current.fence === fence) setProcessing(false)
    }
  }
  const visibleResult =
    resultFence.current === fence
      ? (result ?? options?.recovered ?? null)
      : (options?.recovered ?? null)
  return {
    run,
    refresh,
    result: visibleResult,
    error: resultFence.current === fence ? error : '',
    pending: mutation.isPending || processing,
    dismiss: () => setResult(null),
    confirm: () =>
      visibleResult &&
      ['confirmation', 'partial'].includes(visibleResult.state) &&
      'continuation' in visibleResult
        ? run({
            method: 'post',
            path: options?.continuationPath ?? '/continue',
            body: { continuation: visibleResult.continuation, confirmed: true },
          })
        : Promise.resolve(),
  }
}
