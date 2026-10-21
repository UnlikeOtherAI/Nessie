import { useCallback, useMemo, useState } from 'react'

const storageKey = (page: string): string => `nessie.help.${page}`
const readRemembered = (page: string): boolean | null => {
  try {
    const value = window.localStorage.getItem(storageKey(page))
    return value === 'closed' ? false : value === 'open' ? true : null
  } catch { return null }
}

/** Presentation only: a static help-page key or declared route template, and one open/closed bit. */
export const useHelpRailPreference = (page: string, initialOpen?: boolean, defaultOpen = false) => {
  const initial = useMemo(() => initialOpen ?? readRemembered(page) ?? defaultOpen, [defaultOpen, initialOpen, page])
  const [state, setState] = useState(() => ({ page, open: initial }))
  const open = state.page === page ? state.open : initial
  const setOpen = useCallback((next: boolean) => {
    setState({ page, open: next })
    try { window.localStorage.setItem(storageKey(page), next ? 'open' : 'closed') }
    catch { /* Storage refusal forgets the preference; the current rail still works. */ }
  }, [page])
  return { open, setOpen }
}
