import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useFinancePageAdmission } from '../providers/useFinancePageAdmission'
import { readTeamContentContext, subscribeTeamContent, runInAdmittedTeamContent, isCurrentTeamContent } from '../lib/team-content-context'
import { financeClientKeys } from './finance-clients/keys'
import { FINANCE_CLIENT_LEASE_MS, financeLeaseValid } from './finance-clients/model'

export { useFinancePageAdmission } from '../providers/useFinancePageAdmission'

type ReadOptions = {
  /**
   * Renew the lease with a background read that keeps the admitted value and its callbacks until the replacement
   * arrives, so a page, form or dialog stays put while nothing about its admission changes. The 30-second lease
   * still bounds every value; focus, visibility, team and layer changes retire it at once.
   */
  renewInPlace?: boolean
}

/** Private, short-lived page reads only; never persisted, shared with demo, or reused on remount. */
export const useFinancePageRead = <T>(
  key: readonly unknown[], load: () => Promise<T>, enabled: boolean, { renewInPlace = false }: ReadOptions = {},
) => {
  const admission = useFinancePageAdmission()
  const content = useSyncExternalStore(subscribeTeamContent, readTeamContentContext)
  const { covered } = admission
  // Each mount owns its request start, retirement, and freshness lease.
  const owner = useId()
  const [cycle, setCycle] = useState(0)
  const [, setLapsed] = useState(0)
  const [visible, setVisible] = useState(() => document.visibilityState !== 'hidden')
  const generation = useRef({ value: 0 })
  const lifetime = useRef({ mounted: false })
  const renewal = useRef<(() => void) | null>(null)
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
    const timer = window.setInterval(() => {
      if (renewal.current && document.visibilityState !== 'hidden') renewal.current()
      else retire()
    }, FINANCE_CLIENT_LEASE_MS - 5_000)
    document.addEventListener('visibilitychange', retire)
    window.addEventListener('focus', retire)
    return () => {
      currentLifetime.mounted = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', retire)
      window.removeEventListener('focus', retire)
    }
  }, [])
  const admitted = admission.enabled && enabled && visible && !covered && content.key !== null
  const query = useQuery({
    queryKey: financeClientKeys.page(admission.identity, key, boundary, owner, cycle),
    enabled: admitted,
    gcTime: 0, staleTime: 0, retry: false, placeholderData: undefined,
    refetchOnWindowFocus: false, refetchOnReconnect: true,
    queryFn: async ({ signal }) => {
      const started = generation.current.value
      const requestedAt = Date.now()
      const value = await runInAdmittedTeamContent(content, load)
      if (signal.aborted || started !== generation.current.value || document.visibilityState === 'hidden'
        || !financeLeaseValid(requestedAt, Date.now(), requestedAt))
        throw new DOMException('Retired Finance read', 'AbortError')
      return { value, receivedAt: requestedAt }
    },
  })
  renewal.current = renewInPlace && admitted && query.data && !query.isError
    ? () => { void query.refetch({ cancelRefetch: false }) } : null
  const receivedAt = query.data?.receivedAt
  useEffect(() => {
    if (!renewInPlace || receivedAt === undefined) return
    // A replacement that has not arrived by the end of the lease takes the old value off the page.
    const lapse = window.setTimeout(() => setLapsed(value => value + 1),
      Math.max(0, receivedAt + FINANCE_CLIENT_LEASE_MS - Date.now()))
    return () => window.clearTimeout(lapse)
  }, [receivedAt, renewInPlace])
  const data = admitted && !query.isError
    && financeLeaseValid(query.data?.receivedAt ?? 0, Date.now(), minimum.current)
    ? query.data?.value : undefined
  const readGeneration = generation.current.value
  const canUse = () => Boolean(data && lifetime.current.mounted && admitted
    && document.visibilityState !== 'hidden' && generation.current.value === readGeneration
    && isCurrentTeamContent(content)
    && financeLeaseValid(query.data?.receivedAt ?? 0, Date.now(), minimum.current))
  return { ...query, data, canUse, isLoading: !data && !query.isError,
    refetch: () => { generation.current.value++; minimum.current = Date.now(); setCycle(value => value + 1) } }
}
