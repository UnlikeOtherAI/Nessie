import { hashKey, type QueryClient, type QueryKey } from '@tanstack/react-query'
import { isCurrentTeamContent, readTeamContentContext, scopedContentStorageKey, type TeamContentContext } from './team-content-context'

export const DEV_CACHE_KEY = 'nessie.dev.v1'
const MAX_CHARS = 2_500_000
const MAX_RECORDS = 96
const DAY = 86_400_000
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
type Entry = { id: string; at: number; data: unknown }
type Projection = (data: unknown) => unknown
const stores = new WeakMap<TeamContentContext, ReturnType<typeof devStore>>()

/** The query generation is unique to one document. Only the admitted scope is stable across launches. */
function identity(key: QueryKey, context: TeamContentContext) {
  return hashKey(key.map(value => value === context.generation ? null : value))
}

export function devStore(storage: () => Store, now = Date.now) {
  let scope: string | undefined
  let rows: Map<string, Entry> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const clear = () => {
    clearTimeout(timer)
    timer = undefined
    rows = undefined
    try { storage().removeItem(DEV_CACHE_KEY) } catch { /* Storage is optional. */ }
  }
  function load() {
    if (rows) return rows
    const map = new Map<string, Entry>()
    try {
      const raw = storage().getItem(DEV_CACHE_KEY)
      if (raw) {
        if (raw.length > MAX_CHARS) throw Error()
        const saved = JSON.parse(raw)
        if (saved.scope !== scope || !Array.isArray(saved.rows) || saved.rows.length > MAX_RECORDS) throw Error()
        for (const row of saved.rows) {
          if (typeof row?.id === 'string' && Number.isFinite(row.at) && row.at <= now() && now() - row.at < DAY) {
            map.set(row.id, row)
          }
        }
      }
    } catch { clear() }
    rows = map
    return map
  }
  function flush() {
    clearTimeout(timer)
    timer = undefined
    if (!scope || !rows) return
    const ordered = [...rows.values()].sort((a, b) => b.at - a.at)
    let budget = MAX_CHARS - 256
    const saved: string[] = []
    for (const row of ordered) {
      const json = JSON.stringify(row)
      if (saved.length >= MAX_RECORDS || json.length + 1 > budget || now() - row.at >= DAY) {
        rows.delete(row.id)
        continue
      }
      budget -= json.length + 1
      saved.push(json)
    }
    while (saved.length) {
      try {
        storage().setItem(DEV_CACHE_KEY, '{"scope":' + JSON.stringify(scope) + ',"rows":[' + saved.join(',') + ']}')
        return
      } catch { saved.pop() }
    }
    clear()
  }
  return {
    activate(next: string) {
      if (scope && scope !== next) clear()
      scope = next
    },
    read(id: string) {
      const entry = scope && load().get(id)
      return entry && now() - entry.at < DAY ? entry.data : undefined
    },
    save(id: string, data: unknown) {
      if (!scope || data === undefined) return
      const previous = load().get(id)
      if (previous && now() - previous.at < DAY / 2 && JSON.stringify(previous.data) === JSON.stringify(data)) return
      load().set(id, { id, at: now(), data })
      // A continuous stream must not keep postponing the write.
      timer ??= setTimeout(flush, 250)
    },
    forget(id: string) {
      if (scope && load().delete(id)) flush()
    },
    clear, flush,
  }
}

/** Only opted-in, schema-checked reads enter the cache. Mutations and query metadata never do. */
export function devSnapshot<T>(key: QueryKey, schema: { parse(data: unknown): T }, display?: (value: T) => T) {
  const context = readTeamContentContext()
  const id = identity(key, context)
  const project = (raw: unknown) => {
    try {
      const data = schema.parse(raw)
      return display ? display(data) : data
    } catch { return undefined }
  }
  return {
    meta: { devProjection: project },
    initialData: () => {
      const store = stores.get(context)
      if (!store || !isCurrentTeamContent(context)) return undefined
      const raw = store.read(id)
      if (raw === undefined) return undefined
      const data = project(raw)
      if (data === undefined) store.forget(id)
      return data
    },
    initialDataUpdatedAt: 0,
    refetchOnMount: 'always' as const,
    refetchOnWindowFocus: 'always' as const,
    refetchOnReconnect: 'always' as const,
  }
}

export function forgetDevSnapshot(context: TeamContentContext, key: QueryKey) {
  stores.get(context)?.forget(identity(key, context))
}

export function bindDevSnapshots(client: QueryClient, context: TeamContentContext) {
  const key = scopedContentStorageKey(DEV_CACHE_KEY, context)
  const store = devStore(() => ({
    getItem: () => key && window.localStorage.getItem(key),
    setItem: (_, value) => { if (key && isCurrentTeamContent(context)) window.localStorage.setItem(key, value) },
    removeItem: () => { if (key) window.localStorage.removeItem(key) },
  }))
  stores.set(context, store)
  client.getQueryCache().subscribe(event => {
    if (!key || !isCurrentTeamContent(context) || event.type !== 'updated') return
    const { query, action } = event
    const project = query.meta?.devProjection as Projection | undefined
    if (action.type === 'error') {
      const status = (action.error as { status?: number })?.status
      if (status === 401) store.clear()
      if (project && status !== undefined && [401, 403, 404, 410].includes(status)) {
        const prefix = query.queryKey[2] === 'session-view' ? query.queryKey.slice(0, 4) : query.queryKey
        store.forget(identity(prefix, context))
        if (prefix[2] === 'session-view') store.forget(identity([...prefix, 'transcript'], context))
        // An active observer can keep returning its previous data after a failed background read.
        for (const record of client.getQueryCache().findAll({ queryKey: prefix, exact: prefix[2] !== 'session-view' })) {
          if (record !== query) void record.cancel({ silent: true })
          record.setState({ data: undefined, dataUpdatedAt: 0, status: 'error', error: action.error })
        }
      }
    } else if (project && action.type === 'success') {
      store.save(identity(query.queryKey, context), project(query.state.data))
    }
  })
  return store
}
