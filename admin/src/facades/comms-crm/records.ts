import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import { CrmDirectorySchema, CrmObjectSchema, CrmRecordDetailSchema, CrmMutationResultSchema,
  type CrmRecordKind, type CrmMutationResult } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { usePagedList } from '../pagination/usePagedList'
import { commsCrmKeys } from './keys'
import { commsContactKeys } from '../comms-contacts/keys'
import { customerCommsKeys } from '../comms/keys'

export type CrmScope = { kind: CrmRecordKind; teamId: string; provider: 'deepcrm' | 'hubspot' }
const base = (scope: CrmScope) => `/api/comms/crm-records/${scope.kind}/${scope.provider}/${encodeURIComponent(scope.teamId)}`
export const crmRecordPath = (scope: CrmScope, id: string) =>
  `/comms/${scope.kind === 'businesses' ? 'businesses' : 'customers'}/${scope.provider}/${encodeURIComponent(scope.teamId)}/${encodeURIComponent(id)}`
export const crmFieldsPath = (kind: CrmRecordKind, teamId = '') =>
  `/comms/fields/${kind}${teamId ? `?team=${encodeURIComponent(teamId)}` : ''}`

export const useCrmRecordSchema = (scope: CrmScope | null) => {
  const api = useApiClient(); const { me } = useAuthSession()
  return useQuery({
    queryKey: [...commsCrmKeys.all, 'fields', me?.user.id, scope?.kind, scope?.provider, scope?.teamId],
    enabled: Boolean(scope), placeholderData: undefined,
    queryFn: async () => CrmObjectSchema.parse(await api.get(`${base(scope!)}/schema`)),
  })
}
export const useCrmRecordDetail = (scope: CrmScope | null, id: string) => {
  const api = useApiClient(); const { me } = useAuthSession()
  return useQuery({
    queryKey: [...commsCrmKeys.all, 'record', me?.user.id, scope?.kind, scope?.provider, scope?.teamId, id],
    enabled: Boolean(scope && id), placeholderData: undefined,
    queryFn: async () => CrmRecordDetailSchema.parse(await api.get(`${base(scope!)}/records/${encodeURIComponent(id)}`)),
  })
}
export const useCrmDirectory = (kind: CrmRecordKind, teamId: string, query: string) => {
  const { me } = useAuthSession()
  return usePagedList({
    backward: 'trail', items: (data) => data.records,
    meta: (data) => ({ hasMore: Boolean(teamId && data.nextCursor), nextCursor: data.nextCursor, prevCursor: null }),
    params: { teamId: teamId || undefined, query: query || undefined }, path: `/api/comms/crm-records/${kind}`,
    queryKey: [...commsCrmKeys.all, 'directory', me?.user.id, kind], schema: CrmDirectorySchema,
  })
}

/** Challenges never count as saved and mutations never retry themselves. */
export const useCrmAction = (scope: CrmScope, onDone: (result: Extract<CrmMutationResult, { state: 'done' }>) => void) => {
  const api = useApiClient(); const queryClient = useQueryClient()
  const [result, setResult] = useState<CrmMutationResult | null>(null)
  const [error, setError] = useState('')
  const running = useRef(false)
  const [processing, setProcessing] = useState(false)
  const mutation = useMutation({ retry: false, onError: () => undefined,
    mutationFn: async (input: { method: 'post' | 'put' | 'patch'; path: string; body: unknown }) =>
      CrmMutationResultSchema.parse(await api[input.method](`${base(scope)}${input.path}`, input.body)),
  })
  const run = async (input: Parameters<typeof mutation.mutateAsync>[0]) => {
    if (running.current) return
    running.current = true; setProcessing(true)
    setError(''); setResult(null)
    try {
      const outcome = await mutation.mutateAsync(input)
      setResult(outcome)
      if (outcome.state === 'done') {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: commsCrmKeys.all }),
          queryClient.invalidateQueries({ queryKey: commsContactKeys.all }),
          queryClient.invalidateQueries({ queryKey: customerCommsKeys.overview }),
        ])
        onDone(outcome)
      }
    } catch (failure) { setError(failure instanceof ApiClientError ? failure.code ?? 'failed' : 'failed') }
    finally { running.current = false; setProcessing(false) }
  }
  return { run, result, error, pending: mutation.isPending || processing, dismiss: () => setResult(null),
    confirm: () => result?.state === 'confirmation' ? run({ method: 'post', path: '/continue',
      body: { continuation: result.continuation, confirmed: true } }) : Promise.resolve() }
}
