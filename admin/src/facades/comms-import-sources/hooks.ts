import { useCallback, useMemo, useRef, useState } from 'react'
import {
  CommsImportSourceChoicesSchema,
  CommsImportSourceSessionSchema,
  CommsImportSourceStartSchema,
  CommsImportSourcesSchema,
  type CommsImportSourceChoice,
  type CommsImportSourceProvider,
  type CommsImportSources,
} from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { createAppConnectAuthorizationLauncher } from '../apps/connect-hooks'
import { useApiQuery } from '../shared/api-hooks'
import { commsImportSourceKeys } from './keys'

export type { CommsImportSourceChoice, CommsImportSources }

const ROOT = '/api/v1/comms/import-sources'
const SESSION_POLL_MS = 1500
const privateRead = { gcTime: 0, placeholderData: undefined, retry: false } as const

export const useImportSourceOptions = (scope: string, enabled: boolean) =>
  useApiQuery<CommsImportSources>({
    ...privateRead,
    enabled,
    path: ROOT,
    queryKey: commsImportSourceKeys.options(scope),
    schema: CommsImportSourcesSchema,
  })

export const useHubSpotImportLists = (scope: string, enabled: boolean) =>
  useApiQuery<CommsImportSourceChoice[]>({
    ...privateRead,
    enabled,
    queryFn: async (api) => CommsImportSourceChoicesSchema.parse(await api.get(`${ROOT}/hubspot/lists`)).choices,
    queryKey: commsImportSourceKeys.hubspotLists(scope),
  })

export const useMailchimpAudiences = (scope: string, sessionId: string | null) =>
  useApiQuery<CommsImportSourceChoice[]>({
    ...privateRead,
    enabled: Boolean(sessionId),
    queryFn: async (api) =>
      CommsImportSourceChoicesSchema.parse(
        await api.get(`${ROOT}/sessions/${encodeURIComponent(sessionId ?? '')}/audiences`),
      ).choices,
    queryKey: commsImportSourceKeys.audiences(scope, sessionId ?? ''),
  })

export type ImportSignIn = {
  account: string | null
  blockedUrl: string | null
  connect: () => void
  failure: 'denied' | 'provider_error' | 'expired' | 'unavailable' | null
  reset: () => void
  sessionId: string | null
  status: 'idle' | 'starting' | 'waiting' | 'authorized' | 'failed'
}

type Attempt = { blockedUrl: string | null; sessionId: string } | 'starting' | 'unavailable' | null

export const useImportSourceSignIn = (provider: CommsImportSourceProvider, scope: string): ImportSignIn => {
  const api = useApiClient()
  const [attempt, setAttempt] = useState<Attempt>(null)
  const generation = useRef(0)
  const launcher = useMemo(() => createAppConnectAuthorizationLauncher(window), [])
  const sessionId = attempt && typeof attempt === 'object' ? attempt.sessionId : null
  const session = useApiQuery({
    ...privateRead,
    enabled: Boolean(sessionId),
    path: `${ROOT}/sessions/${encodeURIComponent(sessionId ?? '')}`,
    queryKey: commsImportSourceKeys.session(scope, sessionId ?? ''),
    refetchInterval: (query) => (query.state.data && query.state.data.status !== 'pending' ? false : SESSION_POLL_MS),
    schema: CommsImportSourceSessionSchema,
  })

  const connect = useCallback(() => {
    const epoch = ++generation.current
    setAttempt('starting')
    void api.post(`${ROOT}/${provider}/connect`, {}).then((raw) => {
      if (epoch !== generation.current) return
      const start = CommsImportSourceStartSchema.parse(raw)
      const opened = launcher.open(start.authorizeUrl)
      setAttempt({ blockedUrl: opened ? null : start.authorizeUrl, sessionId: start.sessionId })
    }).catch(() => {
      if (epoch === generation.current) setAttempt('unavailable')
    })
  }, [api, launcher, provider])
  const reset = useCallback(() => { generation.current++; setAttempt(null) }, [])

  const idle = { account: null, blockedUrl: null, connect, failure: null, reset, sessionId: null } as const
  if (attempt === null) return { ...idle, status: 'idle' }
  if (attempt === 'starting') return { ...idle, status: 'starting' }
  if (attempt === 'unavailable' || session.isError) return { ...idle, failure: 'unavailable', status: 'failed' }
  const state = session.data
  if (!state || state.status === 'pending') return { ...idle, blockedUrl: attempt.blockedUrl, status: 'waiting' }
  if (state.status === 'authorized') {
    return { ...idle, account: state.account, sessionId: attempt.sessionId, status: 'authorized' }
  }
  if (state.status === 'closed') return { ...idle, status: 'idle' }
  return { ...idle, failure: state.status === 'expired' ? 'expired' : state.failure ?? 'provider_error', status: 'failed' }
}
