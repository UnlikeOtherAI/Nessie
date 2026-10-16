import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { hashKey, QueryClientContext, useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query'

/** Ownership only: all data and fetch deduplication remain in the team QueryClient. */
export const createLayerReads = () => {
  const reads = new Map<string, { key: QueryKey; count: number }>()
  return {
    keys: () => [...reads.values()].map(({ key }) => key),
    register: (key: QueryKey) => {
      const hash = hashKey(key)
      const existing = reads.get(hash)
      reads.set(hash, { key, count: (existing?.count ?? 0) + 1 })
      return () => {
        const current = reads.get(hash)
        if (!current) return
        if (current.count > 1) current.count -= 1
        else reads.delete(hash)
      }
    },
  }
}
type LayerReads = ReturnType<typeof createLayerReads>
const LayerReadContext = createContext<{ covered: boolean; reads: LayerReads } | null>(null)

/** Mounted by the existing navigation/overlay layer, including nested stages. */
export const LayerReadActivityProvider = ({ children, covered }: { children: ReactNode; covered: boolean }) => {
  const [reads] = useState(createLayerReads)
  return <LayerReadContext.Provider value={{ covered, reads }}>{children}</LayerReadContext.Provider>
}

/** Pause this observer, never cancel the canonical fetch needed by another observer. */
export const useLayerRead = (key: QueryKey, enabled = true): boolean => {
  const layer = useContext(LayerReadContext)
  const client = useQueryClient()
  const hash = hashKey(key)
  const keyRef = useRef(key)
  keyRef.current = key
  const covered = layer?.covered ?? false
  const [observedCovered, setObservedCovered] = useState(covered)
  const reads = layer?.reads
  useLayoutEffect(() => enabled ? reads?.register(keyRef.current) : undefined, [enabled, hash, reads])
  useLayoutEffect(() => {
    if (observedCovered === covered) return
    // Keep this observer disabled until the reveal has marked its exact read
    // stale. Enabling then joins one canonical fetch, including a shared fetch
    // already needed by a global observer. No cancellation or staleTime change.
    if (enabled) void client.invalidateQueries({ queryKey: keyRef.current, exact: true, refetchType: 'none' })
    setObservedCovered(covered)
  }, [client, covered, enabled, hash, observedCovered])
  return enabled && !covered && !observedCovered
}

export const refreshLayerReads = (client: QueryClient, reads?: LayerReads): Promise<unknown> => {
  const keys = reads?.keys() ?? []
  if (!keys.length) {
    // Unadapted pages must still refresh. This compatibility path keeps their
    // existing active-read behavior until their owning reads are registered.
    return client.refetchQueries({ type: 'active' }, { cancelRefetch: false })
  }
  const hashes = new Set(keys.map(hashKey))
  return client.refetchQueries({ type: 'active', predicate: (query) => hashes.has(query.queryHash) },
    { cancelRefetch: false })
}

/** Use the actual keyed team client; isolated navigation without data is inert. */
export const useLayerRefresh = (): (() => Promise<unknown>) => {
  const client = useContext(QueryClientContext)
  const layer = useContext(LayerReadContext)
  return useCallback(() => client ? refreshLayerReads(client, layer?.reads) : Promise.resolve(), [client, layer?.reads])
}
