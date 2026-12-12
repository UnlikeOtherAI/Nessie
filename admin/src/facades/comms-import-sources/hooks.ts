import { useQuery } from '@tanstack/react-query'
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
import { commsImportSourceKeys } from './keys'

export type { CommsImportSourceChoice, CommsImportSources }

/**
 * Where an import can read people from besides a file
 * (docs/standards/comms-contact-lists.md → "Import sources"). Every read is
 * the signed-in person's, for the team they are in, and none of it is kept
 * once the dialog that asked is gone.
 */
const ROOT = '/api/v1/comms/import-sources'
const SESSION_POLL_MS = 1500
const privateRead = { gcTime: 0, placeholderData: undefined, retry: false } as const

/** Which sources this server and this team can offer the person. */
export const useImportSourceOptions = (scope: string, enabled: boolean) => {
  const api = useApiClient()
  return useQuery<CommsImportSources>({
    ...privateRead,
    enabled,
    queryKey: commsImportSourceKeys.options(scope),
    queryFn: async () => CommsImportSourcesSchema.parse(await api.get(ROOT)),
  })
}

/** The contact lists of the team's HubSpot portal. */
export const useHubSpotImportLists = (scope: string, enabled: boolean) => {
  const api = useApiClient()
  return useQuery<CommsImportSourceChoice[]>({
    ...privateRead,
    enabled,
    queryKey: commsImportSourceKeys.hubspotLists(scope),
    queryFn: async () => CommsImportSourceChoicesSchema.parse(await api.get(`${ROOT}/hubspot/lists`)).choices,
  })
}

/** The audiences of the Mailchimp account a sign-in reached. */
export const useMailchimpAudiences = (scope: string, sessionId: string | null) => {
  const api = useApiClient()
  return useQuery<CommsImportSourceChoice[]>({
    ...privateRead,
    enabled: Boolean(sessionId),
    queryKey: commsImportSourceKeys.audiences(scope, sessionId ?? ''),
    queryFn: async () => CommsImportSourceChoicesSchema.parse(
      await api.get(`${ROOT}/sessions/${encodeURIComponent(sessionId ?? '')}/audiences`)).choices,
  })
}

export type ImportSignIn = {
  /** What the account is called, once Mailchimp has said. */
  account: string | null
  /** The sign-in's address, offered as a link when the browser kept its window from opening. */
  blockedUrl: string | null
  connect: () => void
  /** Why it did not work, as a string key's last segment; null while it has not failed. */
  failure: 'denied' | 'provider_error' | 'expired' | 'unavailable' | null
  /** Forget the sign-in: it was used, or the person is starting over. */
  reset: () => void
  /** The session to read through, once the service has agreed. */
  sessionId: string | null
  status: 'idle' | 'starting' | 'waiting' | 'authorized' | 'failed'
}

type Attempt = { blockedUrl: string | null; sessionId: string } | 'starting' | 'unavailable' | null

/**
 * A sign-in to Mailchimp or LinkedIn for one import. The service's own page
 * opens in a window of its own and returns to the server; this side learns the
 * outcome by reading the session, never from that window.
 */
export const useImportSourceSignIn = (provider: CommsImportSourceProvider, scope: string): ImportSignIn => {
  const api = useApiClient()
  const [attempt, setAttempt] = useState<Attempt>(null)
  const generation = useRef(0)
  const launcher = useMemo(() => createAppConnectAuthorizationLauncher(window), [])
  const sessionId = attempt && typeof attempt === 'object' ? attempt.sessionId : null
  const session = useQuery({
    ...privateRead,
    enabled: Boolean(sessionId),
    queryKey: commsImportSourceKeys.session(scope, sessionId ?? ''),
    queryFn: async () => CommsImportSourceSessionSchema.parse(
      await api.get(`${ROOT}/sessions/${encodeURIComponent(sessionId ?? '')}`)),
    // Asked only while the answer can still change.
    refetchInterval: (query) => (query.state.data && query.state.data.status !== 'pending' ? false : SESSION_POLL_MS),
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
  // A sign-in that was used once is spent: the person connects again for another read.
  if (state.status === 'closed') return { ...idle, status: 'idle' }
  return { ...idle, failure: state.status === 'expired' ? 'expired' : state.failure ?? 'provider_error', status: 'failed' }
}
