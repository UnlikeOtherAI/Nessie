import { useCallback, useLayoutEffect, useRef } from 'react'

/** A stable reader of the last committed value, for callbacks that outlive a render. */
export function useLatest<T>(value: T): () => T {
  const ref = useRef(value)
  useLayoutEffect(() => { ref.current = value })
  return useCallback(() => ref.current, [])
}
