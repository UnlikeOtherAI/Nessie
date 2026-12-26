import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { hashKey, useQuery } from '@tanstack/react-query'
import { useFinancePageAdmission } from '../providers/useFinancePageAdmission'
import { readTeamContentContext, subscribeTeamContent, runInAdmittedTeamContent, isCurrentTeamContent } from '../lib/team-content-context'
import { financeClientKeys } from './finance-clients/keys'
import { FINANCE_CLIENT_LEASE_MS, financeLeaseValid } from './finance-clients/model'
import { useFinanceBookScope } from './finance-entities/book-scope'

export { useFinancePageAdmission } from '../providers/useFinancePageAdmission'

const renewAfter = FINANCE_CLIENT_LEASE_MS - 5_000

export type FinanceReadAudience = 'books' | 'employee' | 'team'

async function readWithinLease<T>(load: () => Promise<T>): Promise<T> {
  const clock = window
  let timer: number | undefined
  try {
    const expired = new Promise<never>((_, reject) => {
      timer = clock.setTimeout(() => reject(new DOMException('Finance read expired', 'TimeoutError')), FINANCE_CLIENT_LEASE_MS)
    })
    return await Promise.race([load(), expired])
  } finally {
    clock.clearTimeout(timer)
  }
}

/**
 * Private, short-lived page reads only; never persisted, shared with demo, or reused on remount.
 * The periodic renewal asks again before the lease ends, and the accepted result stays usable until
 * its own lease does. A team, business, viewer, key, cover, visibility, focus or explicit refresh
 * boundary, and a refused renewal, retire it at once.
 *
 * `books` follows the selected business and waits until it is known. `team` is for the same people but
 * reads what every business shares, such as the list of businesses itself. `employee` is a person's own.
 */
export const useFinancePageRead = <T>(key: readonly unknown[], load: () => Promise<T>, wanted: boolean,
  renewal: 'keep-current' | 'retire' = 'keep-current', audience: FinanceReadAudience = 'books') => {
  const admission = useFinancePageAdmission()
  const scope = useFinanceBookScope()
  const book = audience === 'books' ? scope : null
  const enabled = wanted && (book?.ready ?? true)
  const content = useSyncExternalStore(subscribeTeamContent, readTeamContentContext)
  const { covered } = admission
  // Each mount owns its request start, retirement, and freshness lease.
  const owner = useId()
  const [cycle, setCycle] = useState(0)
  const [, setExpiries] = useState(0)
  const [visible, setVisible] = useState(() => document.visibilityState !== 'hidden')
  const generation = useRef({ value: 0 })
  const lifetime = useRef({ mounted: false })
  const minimum = useRef(Date.now())
  const accepted = useRef<{ scope: string; read: { value: T; receivedAt: number } } | null>(null)
  const fetching = useRef(false)
  const boundary = JSON.stringify([admission.identity, covered, visible, enabled, book?.entityId ?? null])
  const previousBoundary = useRef(boundary)
  if (previousBoundary.current !== boundary) {
    previousBoundary.current = boundary
    accepted.current = null
    generation.current.value++
    minimum.current = Date.now()
  }
  useEffect(() => {
    const currentLifetime = lifetime.current
    currentLifetime.mounted = true
    const retire = () => {
      accepted.current = null
      generation.current.value++
      minimum.current = Date.now()
      setVisible(document.visibilityState !== 'hidden')
      setCycle(value => value + 1)
    }
    // Renewing is not a boundary: blanking an admitted page here would unmount the form being typed in.
    const renew = () => {
      if (!fetching.current) setCycle(value => value + 1)
    }
    const timer = window.setInterval(renewal === 'retire' ? retire : renew, renewAfter)
    document.addEventListener('visibilitychange', retire)
    window.addEventListener('focus', retire)
    return () => {
      currentLifetime.mounted = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', retire)
      window.removeEventListener('focus', retire)
    }
  }, [renewal])
  const admitted = (audience === 'employee' ? admission.employee : admission.enabled) && enabled && visible && !covered && content.key !== null
  const query = useQuery({
    queryKey: financeClientKeys.page(admission.identity, key, boundary, owner, cycle),
    enabled: admitted,
    gcTime: 0, staleTime: 0, retry: false, placeholderData: undefined,
    refetchOnWindowFocus: false, refetchOnReconnect: true,
    queryFn: async ({ signal }) => {
      const started = generation.current.value
      const requestedAt = Date.now()
      const value = await readWithinLease(() => runInAdmittedTeamContent(content, load))
      if (signal.aborted || started !== generation.current.value || document.visibilityState === 'hidden'
        || !financeLeaseValid(requestedAt, Date.now(), requestedAt))
        throw new DOMException('Retired Finance read', 'AbortError')
      return { value, receivedAt: requestedAt }
    },
  })
  fetching.current = query.isFetching
  const receivedAt = query.data?.receivedAt
  useEffect(() => {
    if (renewal === 'keep-current' && receivedAt !== undefined && Date.now() - receivedAt >= renewAfter) {
      setCycle(value => value + 1)
    }
  }, [renewal, receivedAt])
  const readScope = hashKey(financeClientKeys.page(admission.identity, key, boundary, owner, 0))
  if (!admitted || query.isError || readScope !== accepted.current?.scope) accepted.current = null
  if (admitted && !query.isError && query.data) accepted.current = { scope: readScope, read: query.data }
  const latest = accepted.current?.read
  const current = latest && financeLeaseValid(latest.receivedAt, Date.now(), minimum.current) ? latest : null
  const data = current?.value
  const expiresAt = current ? current.receivedAt + FINANCE_CLIENT_LEASE_MS : null
  useEffect(() => {
    if (expiresAt === null) return
    // Re-render when the lease ends, so a result whose renewal is still pending leaves the page.
    const timer = window.setTimeout(() => setExpiries(value => value + 1), Math.max(0, expiresAt - Date.now()))
    return () => window.clearTimeout(timer)
  }, [expiresAt])
  const readGeneration = generation.current.value
  const canUse = () => Boolean(data !== undefined && accepted.current?.read === current
    && lifetime.current.mounted && admitted
    && document.visibilityState !== 'hidden' && generation.current.value === readGeneration
    && isCurrentTeamContent(content)
    && financeLeaseValid(current?.receivedAt ?? 0, Date.now(), minimum.current))
  return { ...query, data, canUse, isLoading: data === undefined && !query.isError,
    refetch: () => {
      accepted.current = null
      generation.current.value++
      minimum.current = Date.now()
      setCycle(value => value + 1)
    } }
}
