import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'

import { teamCalendarKeys } from '../../facades/team-calendar/keys'

/** How often an open calendar is read again while somebody can see it. */
export const CHECK_EVERY_MS = 5 * 60 * 1000

/**
 * Keeps an open calendar true: the week on screen is read again when the
 * person comes back to it and every few minutes while it is visible, and
 * never while it is hidden. Returns the time of the last look, so a page left
 * open overnight moves on to the new day with the same check.
 */
export const useKeepFresh = (): Date => {
  const queryClient = useQueryClient()
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const check = () => {
      if (document.visibilityState !== 'visible') return
      setNow(new Date())
      void queryClient.invalidateQueries({ queryKey: teamCalendarKeys.all })
    }
    const timer = window.setInterval(check, CHECK_EVERY_MS)
    document.addEventListener('visibilitychange', check)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [queryClient])
  return now
}
