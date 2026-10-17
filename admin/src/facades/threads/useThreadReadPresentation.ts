import { hashKey, useQueryClient, type QueryKey } from '@tanstack/react-query'
import { useCallback, useRef, useSyncExternalStore } from 'react'
import { isThreadReadPresentationWithheld } from './message-read-reconciliation'

/** Project the existing exact-query recovery receipt; never copy or clear bodies. */
export const useThreadReadPresentation = (key: QueryKey): boolean => {
  const client = useQueryClient()
  const keyRef = useRef(key)
  keyRef.current = key
  const subscribe = useCallback((changed: () => void) => client.getQueryCache().subscribe((event) => {
    if (event.query.queryHash === hashKey(keyRef.current)) changed()
  }), [client])
  const snapshot = useCallback(() => isThreadReadPresentationWithheld(client, keyRef.current), [client])
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}
