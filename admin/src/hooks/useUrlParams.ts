import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

export type SearchParamPatch = Record<string, string | number | null | undefined>

/**
 * Patch URL search parameters in place (`replace: true`), removing any key
 * whose value is `null`, `undefined`, or `''`, and optionally clearing a list
 * of dependent keys (such as paging cursors).
 */
export const useSearchParamPatch = (clearOnChange: readonly string[] = []) => {
  const [params, setParams] = useSearchParams()
  const clearKey = clearOnChange.join('\0')

  const patch = useCallback(
    (values: SearchParamPatch, options?: { clear?: readonly string[]; replace?: boolean }) => {
      const toClear = options?.clear ?? (clearKey ? clearKey.split('\0') : [])
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous)
          for (const [key, value] of Object.entries(values)) {
            if (value === null || value === undefined || value === '') next.delete(key)
            else next.set(key, String(value))
          }
          for (const key of toClear) {
            if (!(key in values)) next.delete(key)
          }
          return next
        },
        { replace: options?.replace ?? true },
      )
    },
    [clearKey, setParams],
  )

  return [params, patch] as const
}

/**
 * Local input state synced with a URL search parameter and debounced back to
 * the URL with `replace: true`.
 */
export const useDebouncedSearchParam = (
  key: string,
  options?: { clear?: readonly string[]; delayMs?: number },
) => {
  const delayMs = options?.delayMs ?? 300
  const [params, patch] = useSearchParamPatch(options?.clear)
  const committed = params.get(key) ?? ''
  const [draft, setDraft] = useState(committed)
  const [synced, setSynced] = useState(committed)

  if (synced !== committed) {
    setSynced(committed)
    setDraft(committed)
  }

  useEffect(() => {
    const trimmed = draft.trim()
    if (trimmed === committed) return undefined
    const timer = window.setTimeout(() => patch({ [key]: trimmed || null }), delayMs)
    return () => window.clearTimeout(timer)
  }, [committed, delayMs, draft, key, patch])

  return { committed, draft, setDraft } as const
}
