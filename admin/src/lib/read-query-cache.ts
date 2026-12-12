import { hashKey, type Query, type QueryClient, type QueryKey } from '@tanstack/react-query'
import { z } from 'zod'

export const READ_CACHE_KEY = 'nessie.read-cache.v2'
export const READ_CACHE_VERSION = 2
export const READ_CACHE_MAX_AGE = 24 * 60 * 60 * 1000
export const READ_CACHE_MAX_CHARS = 1_000_000
const MAX_ENTRIES = 60
const RENEW_AFTER = READ_CACHE_MAX_AGE / 2
const LEGACY_KEY = 'nessie.read-cache.v1'

/** Remove old files for every team, including the original unscoped cache. */
export const purgeLegacyReadSnapshots = (storage: Pick<Storage, 'length' | 'key' | 'removeItem'>): void => {
  try {
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index))
    for (const key of keys) {
      if (key === LEGACY_KEY || key?.endsWith(`:${LEGACY_KEY}`)) storage.removeItem(key)
    }
  } catch { /* Optional storage must never block admission. */ }
}

const SnapshotSchema = z.object({
  version: z.literal(READ_CACHE_VERSION),
  scope: z.string(),
  entries: z.array(z.object({
    key: z.array(z.unknown()), data: z.unknown(), updatedAt: z.number().finite().positive(),
  })).max(MAX_ENTRIES),
})
type Entry = z.infer<typeof SnapshotSchema>['entries'][number]
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
type Projection = { json: string; updatedAt: number }
type Confirmed = Projection & { data: unknown }
export type ReadRetirement = {
  families: QueryKey[]
  revisions: { key: QueryKey; update: (data: unknown) => unknown }[]
  /**
   * Reads this refusal cannot speak for, asked again so their own answer
   * decides: a refused part of a record says nothing about the record itself.
   */
  recheck?: QueryKey[]
}

/** A bounded disk projection of selected React Query reads, never authority. */
export const createReadQueryCache = ({
  queryClient, storage, project, deniedFamilies, retireDenied, retain, now = Date.now,
}: {
  queryClient: QueryClient
  storage: () => Store
  project: (key: QueryKey, data: unknown) => unknown | undefined
  deniedFamilies?: (key: QueryKey) => QueryKey[]
  retireDenied?: (key: QueryKey) => ReadRetirement
  /** Durable navigation metadata, still subject to scope retirement and live refusal. */
  retain?: (key: QueryKey) => boolean
  now?: () => number
}) => {
  let scope: string | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let unsubscribe: (() => void) | undefined
  let unsubscribeMutations: (() => void) | undefined
  let lastSerialized: string | undefined
  const persisted = new Map<string, Projection>()
  const observed = new Map<string, Projection>()
  const confirmed = new Map<string, Confirmed>()
  const serverReads = new WeakMap<Query, { data: unknown; updatedAt: number }>()
  const remove = () => {
    lastSerialized = undefined
    persisted.clear()
    try { storage().removeItem(READ_CACHE_KEY) } catch { /* Storage is optional. */ }
  }
  const cancelSave = () => { clearTimeout(timer); timer = undefined }
  const fresh = (key: QueryKey, at: number) => at <= now() && (retain?.(key) || now() - at < READ_CACHE_MAX_AGE)
  const projectQuery = (
    key: QueryKey, data: unknown, updatedAt: number,
  ): (Projection & { data: unknown }) | undefined => {
    if (data === undefined || !fresh(key, updatedAt)) return undefined
    const projected = project(key, data)
    return projected === undefined ? undefined : { json: JSON.stringify(projected), data: projected, updatedAt }
  }

  const flush = () => {
    cancelSave()
    if (!scope) return
    try {
      const entries: Entry[] = []
      const next = new Map<string, Projection>()
      let size = JSON.stringify({ version: READ_CACHE_VERSION, scope, entries: [] }).length
      const queries = queryClient.getQueryCache().getAll()
        .sort((a, b) => Number(Boolean(retain?.(b.queryKey))) - Number(Boolean(retain?.(a.queryKey)))
          || b.state.dataUpdatedAt - a.state.dataUpdatedAt)
      for (const query of queries) {
        const value = queryClient.isMutating() ? confirmed.get(query.queryHash)
          : projectQuery(query.queryKey, query.state.data, query.state.dataUpdatedAt)
        if (!value) { observed.delete(query.queryHash); continue }
        if (!fresh(query.queryKey, value.updatedAt)) continue
        observed.set(query.queryHash, value)
        if (entries.length === MAX_ENTRIES) continue
        const previous = persisted.get(query.queryHash)
        // An identical successful refresh renews age only when needed. Ordinary
        // realtime notifications must not rewrite an otherwise identical file.
        const updatedAt = previous?.json === value.json && fresh(query.queryKey, previous.updatedAt)
          && value.updatedAt - previous.updatedAt < RENEW_AFTER ? previous.updatedAt : value.updatedAt
        const entry = { key: [...query.queryKey], data: value.data, updatedAt }
        const length = JSON.stringify(entry).length + 1
        if (size + length > READ_CACHE_MAX_CHARS) continue
        entries.push(entry)
        next.set(query.queryHash, { json: value.json, updatedAt })
        size += length
      }
      // Stable ordering avoids writes when unchanged reads finish in a different order.
      entries.sort((a, b) => hashKey(a.key).localeCompare(hashKey(b.key)))
      if (!entries.length && lastSerialized === undefined) return
      const serialized = JSON.stringify({ version: READ_CACHE_VERSION, scope, entries })
      if (serialized === lastSerialized) return
      storage().setItem(READ_CACHE_KEY, serialized)
      lastSerialized = serialized
      persisted.clear()
      for (const [key, value] of next) persisted.set(key, value)
    } catch { remove() }
  }
  const schedule = () => { if (!timer) timer = setTimeout(flush, 1_000) }

  const start = () => {
    unsubscribe?.()
    unsubscribeMutations?.()
    // An already restored projection is acknowledged display data. A pending
    // optimistic write cannot replace it until its mutation has settled.
    if (!queryClient.isMutating()) for (const query of queryClient.getQueryCache().getAll()) {
      const value = projectQuery(query.queryKey, query.state.data, query.state.dataUpdatedAt)
      if (value) confirmed.set(query.queryHash, value)
    }
    unsubscribeMutations = queryClient.getMutationCache().subscribe(() => {
      if (scope && !queryClient.isMutating()) schedule()
    })
    unsubscribe = queryClient.getQueryCache().subscribe((event) => {
      if (!scope || (event.type !== 'updated' && event.type !== 'removed')) return
      if (event.type === 'updated' && event.action.type === 'error') {
        const error = event.query.state.error
        const status = error && 'status' in error ? error.status : undefined
        if (status === 401 || status === 403 || status === 404) {
          // A refused canonical family also clears its display projections.
          // A 401 ends all saved reads; narrower refusals stay in their family.
          const families = deniedFamilies?.(event.query.queryKey) ?? [event.query.queryKey]
          const retirement = status === 401 ? undefined : retireDenied?.(event.query.queryKey)
          if (status === 401) confirmed.clear()
          else {
            families.push(...retirement?.families ?? [])
            for (const { key, update } of retirement?.revisions ?? []) {
              const hash = hashKey(key)
              const previous = confirmed.get(hash)
              const value = previous && projectQuery(key, update(previous.data), previous.updatedAt)
              if (value) confirmed.set(hash, value)
              else confirmed.delete(hash)
              queryClient.setQueryData(key, update)
            }
          }
          const queries = status === 401 ? queryClient.getQueryCache().getAll()
            : families.flatMap((queryKey) => queryClient.getQueryCache().findAll({ queryKey }))
          // A known-refused file cannot wait for an unrelated pending mutation.
          // Discard it synchronously before writing the remaining confirmed reads.
          remove()
          for (const query of queries) {
            // Cancellation is synchronous; suppress its normal rollback so it
            // cannot resurrect an older successful value after this refusal.
            void query.cancel({ revert: false, silent: true })
            query.setState({ data: undefined, dataUpdatedAt: 0, status: 'error',
              fetchStatus: 'idle', error: event.query.state.error })
          }
          flush()
          // Only a read somebody is looking at is fetched now; any other is
          // marked stale and asks again when it is next shown.
          for (const queryKey of retirement?.recheck ?? []) void queryClient.invalidateQueries({ queryKey })
          return
        }
      }
      if (event.type === 'updated' && event.action.type !== 'success' && event.action.type !== 'setState') return
      const previous = observed.get(event.query.queryHash)
      const value = event.type === 'removed' ? undefined
        : projectQuery(event.query.queryKey, event.query.state.data, event.query.state.dataUpdatedAt)
      if (event.type === 'updated' && event.action.type === 'success' && !event.action.manual) {
        serverReads.set(event.query, { data: event.query.state.data, updatedAt: event.query.state.dataUpdatedAt })
      }
      const sourceKey = event.query.meta?.savedReadSource
      const source = Array.isArray(sourceKey)
        ? queryClient.getQueryCache().find({ queryKey: sourceKey, exact: true }) : undefined
      const receipt = source && serverReads.get(source)
      const fromServer = event.type === 'updated' && event.action.type === 'success' && (!event.action.manual
        || (receipt && source?.state.data === receipt.data && source.state.dataUpdatedAt === receipt.updatedAt
          && value?.updatedAt === receipt.updatedAt))
      if (!value) confirmed.delete(event.query.queryHash)
      else if (!queryClient.isMutating() || fromServer) confirmed.set(event.query.queryHash, value)
      if (value) observed.set(event.query.queryHash, value)
      else observed.delete(event.query.queryHash)
      if (previous?.json !== value?.json
        || (value && persisted.has(event.query.queryHash)
          && value.updatedAt - persisted.get(event.query.queryHash)!.updatedAt >= RENEW_AFTER)) schedule()
    })
  }

  const activate = (nextScope: string) => {
    if (scope === nextScope) return
    cancelSave()
    if (scope !== null) {
      scope = null
      void queryClient.cancelQueries()
      queryClient.clear()
    }
    lastSerialized = undefined
    persisted.clear(); observed.clear(); confirmed.clear()
    scope = nextScope
    try {
      const raw = storage().getItem(READ_CACHE_KEY)
      if (!raw) return
      if (raw.length > READ_CACHE_MAX_CHARS) { remove(); return }
      const parsed = SnapshotSchema.safeParse(JSON.parse(raw))
      if (!parsed.success || parsed.data.scope !== scope) { remove(); return }
      lastSerialized = raw
      for (const entry of parsed.data.entries) {
        const projected = projectQuery(entry.key, entry.data, entry.updatedAt)
        if (!projected) continue
        const hash = hashKey(entry.key)
        persisted.set(hash, projected)
        observed.set(hash, projected)
        confirmed.set(hash, projected)
        const existing = queryClient.getQueryState(entry.key)
        if (existing && existing.dataUpdatedAt >= entry.updatedAt) continue
        queryClient.setQueryData(entry.key, projected.data, { updatedAt: entry.updatedAt })
        queryClient.getQueryCache().get(hash)?.invalidate()
      }
      // Sanitize even a current-version file immediately, before children mount.
      flush()
    } catch { remove() }
  }
  return {
    activate,
    clear: () => { scope = null; cancelSave(); observed.clear(); confirmed.clear(); remove() },
    flush, start,
    stop: () => {
      flush(); cancelSave(); unsubscribe?.(); unsubscribe = undefined
      unsubscribeMutations?.(); unsubscribeMutations = undefined
    },
  }
}
