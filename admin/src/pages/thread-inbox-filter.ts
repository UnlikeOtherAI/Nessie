import { useCallback, useEffect, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { firstPageParams, pagedListParamNames } from '../facades/pagination/cursor-trail'

export const THREADS_UNREAD_ONLY_STORAGE_KEY = 'nessie.threads.unreadOnly'

export const firstThreadPage = (params: URLSearchParams): URLSearchParams => {
  const names = pagedListParamNames('')
  const next = firstPageParams(params, names)
  next.delete(names.scope)
  return next
}

export const readThreadInboxUnreadOnly = (): boolean => {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem(THREADS_UNREAD_ONLY_STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

export const writeThreadInboxUnreadOnly = (unreadOnly: boolean): void => {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(THREADS_UNREAD_ONLY_STORAGE_KEY, String(unreadOnly))
  } catch {
    // Storage can be unavailable in private or constrained browser contexts.
  }
}

// This is deliberately device-local, rather than part of account preferences:
// the filter is a temporary way to work through an inbox on this device.
export const useThreadInboxUnreadOnly = () => {
  const [unreadOnly, setUnreadOnly] = useState(readThreadInboxUnreadOnly)
  const [params, setSearchParams] = useSearchParams()
  const { state } = useLocation()

  useEffect(() => {
    writeThreadInboxUnreadOnly(unreadOnly)
  }, [unreadOnly])

  const toggleUnreadOnly = useCallback(() => {
    // Discard the old trail too. Otherwise switching back resurrects the
    // previous cursor instead of showing the newest activity.
    if (params.has(pagedListParamNames('').scope)) {
      setSearchParams(firstThreadPage(params), { replace: true, state })
    }
    setUnreadOnly((current) => !current)
  }, [params, setSearchParams, state])

  return { toggleUnreadOnly, unreadOnly }
}
