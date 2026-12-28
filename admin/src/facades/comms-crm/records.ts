import { useEffect, useRef, useState } from 'react'
import { useQueries, useQueryClient } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import {
  CrmDirectorySchema,
  CrmMutationResultSchema,
  CrmObjectSchema,
  CrmRecordDetailSchema,
  type CrmCatalog,
  type CrmMutationResult,
  type CrmRecordKind,
} from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useOptionalAuthSession } from '../../providers/AuthSessionProvider'
import { useMutation } from '../../providers/useContentMutation'
import { commsContactKeys } from '../comms-contacts/keys'
import { customerCommsKeys } from '../comms/keys'
import { usePagedList } from '../pagination/usePagedList'
import { useApiQuery } from '../shared/api-hooks'
import { commsCrmKeys, isDeletedRecordSubresourceQuery, sameRecordAtAnyRevision } from './keys'

export type CrmScope = {
  kind: CrmRecordKind
  teamId: string
  provider: 'deepcrm' | 'hubspot'
  objectId?: string
  authorityId?: string
  authorityVersion?: string
}
export const crmScopeBase = (scope: CrmScope) =>
  `/api/v1/comms/crm-records/${scope.kind}/${scope.provider}/${encodeURIComponent(scope.teamId)}${scope.objectId ? `/objects/${encodeURIComponent(scope.objectId)}` : ''}`
export const resolveCrmRecordDetailScope = (input: {
  authority: Pick<CrmScope, 'provider' | 'teamId'> | undefined
  kind: CrmRecordKind
  objectId?: string
  catalog: {
    data?: Pick<CrmCatalog, 'authorityId' | 'authorityVersion' | 'mapping'>
    isError: boolean
  }
}): { scope: CrmScope | null; waitingForCatalog: boolean } => {
  const { authority, kind, objectId, catalog } = input
  if (!authority) return { scope: null, waitingForCatalog: false }
  const actualObject =
    objectId ?? catalog.data?.mapping?.objects[kind === 'contacts' ? 'person' : 'business']
  if (authority.provider === 'deepcrm' && !actualObject && !catalog.data && !catalog.isError) {
    return { scope: null, waitingForCatalog: true }
  }
  return {
    waitingForCatalog: false,
    scope: {
      kind,
      provider: authority.provider,
      teamId: authority.teamId,
      ...(actualObject ? { objectId: actualObject } : {}),
      ...(catalog.data
        ? {
            authorityId: catalog.data.authorityId,
            authorityVersion: catalog.data.authorityVersion,
          }
        : {}),
    },
  }
}
export { crmRecordPath } from './paths'
export const crmFieldsPath = (kind: CrmRecordKind, teamId = '', objectId = '') =>
  withQueryParams(`/comms/fields/${kind}`, { team: teamId, object: objectId })
export const useCrmIdentity = () => {
  const me = useOptionalAuthSession()?.me
  return `${me?.user.id ?? ''}:${me?.context.organizationId ?? ''}:${me?.context.teamId ?? ''}`
}

export const useCrmRecordSchema = (scope: CrmScope | null) => {
  const identity = useCrmIdentity()
  return useApiQuery({
    enabled: Boolean(scope),
    placeholderData: undefined,
    queryFn: async (api) => CrmObjectSchema.parse(await api.get(`${crmScopeBase(scope!)}/schema`)),
    queryKey: commsCrmKeys.recordFields(
      identity,
      scope?.kind,
      scope?.provider,
      scope?.teamId,
      scope?.objectId,
      scope?.authorityId,
      scope?.authorityVersion,
    ),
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
  return useApiQuery({
    enabled: Boolean(scope && id),
    queryFn: async (api) =>
      CrmRecordDetailSchema.parse(
        await api.get(withQueryParams(`${crmScopeBase(scope!)}/records/${encodeURIComponent(id)}`, { includeDeleted })),
      ),
    placeholderData: (previous, previousQuery) =>
      scope?.authorityId && previousQuery && sameRecordAtAnyRevision(previousQuery.queryKey, queryKey)
        ? previous
        : undefined,
    queryKey,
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
    path: `/api/v1/comms/crm-records/${kind}`,
    queryKey: commsCrmKeys.recordDirectoryScope(identity, kind, options?.scope ?? ''),
    schema: CrmDirectorySchema,
  })
}

/** A reference searches a single team's object. HTTP success alone cannot confirm an empty result. */
export const useCrmPickerDirectory = (
  teamId: string, objectId: string, query: string, open: boolean, scope: string,
) => {
  const list = useCrmDirectory('objects', teamId, query, objectId, {
    prefix: 'reference_', enabled: open && Boolean(objectId), scope,
  })
  const read = list.query
  const scopes = read.data?.data.scopes
  const isError = read.isError || scopes?.length === 0 || Boolean(scopes?.some(item => item.status !== 'ready'))
  return { ...list, status: {
    isError, isLoading: read.isLoading || (isError && read.isFetching), refetch: read.refetch,
  } }
}

/** Challenges never count as saved and mutations never retry themselves. */
export const useCrmAction = (
  scope: CrmScope,
  onDone: (result: Extract<CrmMutationResult, { state: 'done' }>) => void,
  options?: { basePath?: string; continuationPath?: string; recovered?: CrmMutationResult | null;
    onRefused?: (failure: ApiClientError) => void; skipRefetchRecordId?: string },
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
  const refresh = async () => {
    const skipRecordId = options?.skipRefetchRecordId
    if (!skipRecordId) {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: commsCrmKeys.all }),
        queryClient.invalidateQueries({ queryKey: commsContactKeys.all }),
        queryClient.invalidateQueries({ queryKey: customerCommsKeys.all }),
      ])
      return
    }
    const isSkipped = (query: { queryKey: readonly unknown[] }) =>
      isDeletedRecordSubresourceQuery(query.queryKey, skipRecordId)
    await Promise.all([
      queryClient.cancelQueries({ predicate: isSkipped }),
      queryClient.invalidateQueries({ predicate: isSkipped, refetchType: 'none' }),
    ])
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: commsCrmKeys.all, predicate: (query) => !isSkipped(query) }),
      queryClient.invalidateQueries({ queryKey: commsContactKeys.all, predicate: (query) => !isSkipped(query) }),
      queryClient.invalidateQueries({ queryKey: customerCommsKeys.all }),
    ])
  }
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
