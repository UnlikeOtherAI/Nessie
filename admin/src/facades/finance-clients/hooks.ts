import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import { FinanceClientCapabilitiesSchema, FinanceClientErrorDetailsSchema, FinanceClientPageSchema,
  FinanceClientResolutionSchema, type FinanceClientRef, type FinanceClientSearchQuery } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useOptionalAuthSession } from '../../providers/AuthSessionProvider'
import { sectionFeatureEnabled } from '../../navigation/section-feature-flags'
import { readTeamContentContext, subscribeTeamContent, runInTeamContent, isCurrentTeamContent } from '../../lib/team-content-context'
import { useOverlayLayerCovered } from '../../navigation/overlay-layer'
import { FINANCE_CLIENT_LEASE_MS, financeLeaseValid } from './model'

export const useFinanceClientAdmission = () => {
  const session = useOptionalAuthSession()
  const me = session?.me
  const content = useSyncExternalStore(subscribeTeamContent, readTeamContentContext)
  const enabled = Boolean(me?.context.teamId && sectionFeatureEnabled('finance', Boolean(me?.user.superAdmin)))
  const identity = JSON.stringify([content.generation, me?.user.id, me?.session.sessionId,
    me?.context.organizationId, me?.context.teamId, enabled])
  return { enabled, identity, organizationId: me?.context.organizationId, teamId: me?.context.teamId }
}

/** Private, short-lived page reads only; never persisted, shared with demo, or reused on remount. */
const useFinanceRead = <T>(key: unknown[], load: () => Promise<T>, enabled: boolean) => {
  const admission = useFinanceClientAdmission()
  const content = useSyncExternalStore(subscribeTeamContent, readTeamContentContext)
  const covered = useOverlayLayerCovered()
  const [cycle, setCycle] = useState(0)
  const [visible, setVisible] = useState(() => document.visibilityState !== 'hidden')
  const generation = useRef({ value: 0 })
  const lifetime = useRef({ mounted: false })
  const minimum = useRef(Date.now())
  const boundary = JSON.stringify([admission.identity, covered, visible, enabled])
  const previousBoundary = useRef(boundary)
  if (previousBoundary.current !== boundary) {
    previousBoundary.current = boundary
    generation.current.value++
    minimum.current = Date.now()
  }
  useEffect(() => {
    const currentLifetime = lifetime.current
    currentLifetime.mounted = true
    const retire = () => {
      generation.current.value++
      minimum.current = Date.now()
      setVisible(document.visibilityState !== 'hidden')
      setCycle(value => value + 1)
    }
    // A new cycle retires pending responses as well as labels and callbacks.
    const timer = window.setInterval(retire, FINANCE_CLIENT_LEASE_MS - 5_000)
    document.addEventListener('visibilitychange', retire)
    window.addEventListener('focus', retire)
    return () => {
      currentLifetime.mounted = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', retire)
      window.removeEventListener('focus', retire)
    }
  }, [])
  const query = useQuery({
    queryKey: ['finance-clients', admission.identity, ...key, boundary, cycle],
    enabled: admission.enabled && enabled && visible && !covered,
    gcTime: 0, staleTime: 0, retry: false, placeholderData: undefined,
    refetchOnWindowFocus: false, refetchOnReconnect: true,
    queryFn: async ({ signal }) => {
      const started = generation.current.value
      const requestedAt = Date.now()
      const value = await runInTeamContent(content, load)
      if (signal.aborted || started !== generation.current.value || document.visibilityState === 'hidden'
        || !financeLeaseValid(requestedAt, Date.now(), requestedAt))
        throw new DOMException('Retired Finance read', 'AbortError')
      return { value, receivedAt: requestedAt }
    },
  })
  const data = admission.enabled && enabled && visible && !covered && !query.isError
    && financeLeaseValid(query.data?.receivedAt ?? 0, Date.now(), minimum.current)
    ? query.data?.value : undefined
  const readGeneration = generation.current.value
  const canUse = () => Boolean(data && lifetime.current.mounted && admission.enabled && enabled && !covered && visible
    && document.visibilityState !== 'hidden' && generation.current.value === readGeneration
    && isCurrentTeamContent(content)
    && financeLeaseValid(query.data?.receivedAt ?? 0, Date.now(), minimum.current))
  return { ...query, data, canUse, isLoading: !data && !query.isError,
    refetch: () => { generation.current.value++; minimum.current = Date.now(); setCycle(value => value + 1) } }
}

export const financeFailureState = (error: unknown) => {
  if (error instanceof ApiClientError) {
    const parsed = FinanceClientErrorDetailsSchema.safeParse(error.details)
    if (parsed.success) return parsed.data.state
    if (error.status === 401 || error.status === 403) return 'denied'
  }
  return 'unavailable'
}

export const useFinanceClientCapabilities = () => {
  const api = useApiClient()
  return useFinanceRead(['capabilities'], async () =>
    FinanceClientCapabilitiesSchema.parse(await api.get('/api/finance/clients/capabilities')), true)
}
export const useFinanceClientSearch = (query: FinanceClientSearchQuery, fence: string, enabled = true) => {
  const api = useApiClient()
  return useFinanceRead(['search', fence, query], async () => {
    const params = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== undefined)
      .map(([name, value]) => [name, String(value)]))
    return FinanceClientPageSchema.parse(await api.get('/api/finance/clients?' + params))
  }, enabled)
}
export const useFinanceClientResolution = (reference: FinanceClientRef, fence: string) => {
  const api = useApiClient()
  return useFinanceRead(['resolve', fence, reference], async () => FinanceClientResolutionSchema.parse(
    await api.get('/api/finance/clients/resolve?' + new URLSearchParams(reference))), true)
}
