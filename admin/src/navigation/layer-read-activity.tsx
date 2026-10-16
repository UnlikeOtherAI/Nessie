import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { hashKey, QueryClientContext, useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query'

const LayerReadContext = createContext<{ covered: boolean } | null>(null)

/** Mounted by the existing navigation/overlay layer, including nested stages. */
export const LayerReadActivityProvider = ({ children, covered }: { children: ReactNode; covered: boolean }) => {
  return <LayerReadContext.Provider value={{ covered }}>{children}</LayerReadContext.Provider>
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

export const refreshLayerReads = (client: QueryClient): Promise<unknown> =>
  // A visible surface can mix registered and unadapted readers. Until caller
  // adoption is complete, explicit refresh must preserve all its active reads.
  // Covered registered observers remain disabled; shared/global reads may join.
  client.refetchQueries({ type: 'active' }, { cancelRefetch: false })

/** Use the actual keyed team client; isolated navigation without data is inert. */
export const useLayerRefresh = (): (() => Promise<unknown>) => {
  const client = useContext(QueryClientContext)
  return useCallback(() => client ? refreshLayerReads(client) : Promise.resolve(), [client])
}
