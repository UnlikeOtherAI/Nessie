import { useCallback, useEffect, useRef, useState } from 'react'

export type TransientSaveState = {
  message?: string
  status: 'error' | 'idle' | 'success'
}

/**
 * Self-clearing save acknowledgement banner ("Saved" for `durationMs`, or
 * standing error message until cleared or replaced).
 */
export const useTransientSaveBanner = (durationMs = 2500) => {
  const [state, setState] = useState<TransientSaveState>({ status: 'idle' })

  useEffect(() => {
    if (state.status !== 'success') return undefined
    const timer = window.setTimeout(() => setState({ status: 'idle' }), durationMs)
    return () => window.clearTimeout(timer)
  }, [durationMs, state.status])

  const markSaved = useCallback(() => setState({ status: 'success' }), [])
  const markError = useCallback((message: string) => setState({ message, status: 'error' }), [])
  const clear = useCallback(() => setState({ status: 'idle' }), [])

  return { clear, markError, markSaved, state } as const
}

/**
 * Run an async callback with unmount-safe pending + error tracking.
 */
export const useAsyncAction = <TArgs extends unknown[], TResult = unknown>(
  action: (...args: TArgs) => Promise<TResult>,
  formatError: (cause: unknown) => string,
) => {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const run = useCallback(
    async (...args: TArgs): Promise<TResult | undefined> => {
      setPending(true)
      setError(null)
      try {
        const result = await action(...args)
        if (mounted.current) setPending(false)
        return result
      } catch (cause) {
        if (mounted.current) {
          setError(formatError(cause))
          setPending(false)
        }
        return undefined
      }
    },
    [action, formatError],
  )

  const clearError = useCallback(() => setError(null), [])

  return { clearError, error, pending, run } as const
}

/**
 * Fixed-interval poller active only while `enabled` is true. Uses the latest
 * callback without restarting the timer on every render.
 */
export const useStepPoll = (
  callback: () => void | Promise<unknown>,
  intervalMs: number,
  enabled: boolean,
) => {
  const ref = useRef(callback)
  ref.current = callback

  useEffect(() => {
    if (!enabled || intervalMs <= 0) return undefined
    const timer = window.setInterval(() => {
      void ref.current()
    }, intervalMs)
    return () => window.clearInterval(timer)
  }, [enabled, intervalMs])
}
