import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'

/**
 * Runs `dismiss` when the live route's pathname changes: the dialogs a trigger
 * opened over one screen belong to it, so a link, Back or an alert that
 * navigates elsewhere must not leave them standing over the next screen. The
 * latest `dismiss` is called, so callers may pass an inline function.
 */
export const useDismissOnRouteChange = (dismiss: () => void): void => {
  const { pathname } = useLocation()
  const latest = useRef(dismiss)
  latest.current = dismiss
  const seen = useRef(pathname)
  useEffect(() => {
    if (seen.current === pathname) return
    seen.current = pathname
    latest.current()
  }, [pathname])
}
