import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { hashKey, useQuery } from '@tanstack/react-query'
import { useFinancePageAdmission } from '../providers/useFinancePageAdmission'
import { readTeamContentContext, subscribeTeamContent, runInAdmittedTeamContent, isCurrentTeamContent } from '../lib/team-content-context'
import { financeClientKeys } from './finance-clients/keys'
import { FINANCE_CLIENT_LEASE_MS, financeLeaseValid } from './finance-clients/model'

export { useFinancePageAdmission } from '../providers/useFinancePageAdmission'

/**
 * Private, short-lived page reads only; never persisted, shared with demo, or reused on remount.
 * The periodic renewal asks again before the lease ends, and the accepted result stays usable until
 * its own lease does. A team, viewer, key, cover, visibility, focus or explicit refresh boundary,
 * and a refused renewal, retire it at once.
 */
export const useFinancePageRead = <T>(key: readonly unknown[], load: () => Promise<T>, enabled: boolean) => {
  const admission = useFinancePageAdmission()
  const content = useSyncExternalStore(subscribeTeamContent, readTeamContentContext)
  const { covered } = admission
  // Each mount owns its request start, retirement, and freshness lease.
  const owner = useId()
  const [cycle, setCycle] = useState(0)
  const [expiries, setExpiries] = useState(0)
  const [visible, setVisible] = useState(() => document.visibilityState !== 'hidden')
  const generation = useRef({ value: 0 })
  const lifetime = useRef({ mounted: false })
  const minimum = useRef(Date.now())
  const accepted = useRef<{ scope: string; value: T; receivedAt: number } | null>(null)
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
    // Renewing is not a boundary: blanking an admitted page here would unmount the form being typed in.
    const renew = () => {
      setVisible(document.visibilityState !== 'hidden')
      setCycle(value => value + 1)
    }
    const timer = window.setInterval(renew, FINANCE_CLIENT_LEASE_MS - 5_000)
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
  const scope = hashKey(financeClientKeys.page(admission.identity, key, boundary, owner, 0))
  if (!admitted || query.isError) accepted.current = null
  else if (query.data) accepted.current = { scope, ...query.data }
  const latest = accepted.current?.scope === scope ? accepted.current : null
  const current = latest && financeLeaseValid(latest.receivedAt, Date.now(), minimum.current) ? latest : null
  const data = current?.value
  const expiresAt = current ? current.receivedAt + FINANCE_CLIENT_LEASE_MS : null
  useEffect(() => {
    if (expiresAt === null) return
    // Re-render when the lease ends, so a result whose renewal is still pending leaves the page.
    const timer = window.setTimeout(() => setExpiries(value => value + 1), Math.max(0, expiresAt - Date.now()) + 1)
    return () => window.clearTimeout(timer)
  }, [expiresAt, expiries])
  const readGeneration = generation.current.value
  const canUse = () => Boolean(data && lifetime.current.mounted && admitted
    && document.visibilityState !== 'hidden' && generation.current.value === readGeneration
    && isCurrentTeamContent(content)
    && financeLeaseValid(current?.receivedAt ?? 0, Date.now(), minimum.current))
  return { ...query, data, canUse, isLoading: !data && !query.isError,
    refetch: () => { generation.current.value++; minimum.current = Date.now(); setCycle(value => value + 1) } }
}
