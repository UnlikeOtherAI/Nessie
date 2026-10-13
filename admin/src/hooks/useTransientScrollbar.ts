import { useCallback, useEffect, useRef, useState } from 'react'

/** Reveal on arrival and activity, even on platforms with always-visible scrollbars. */
export const useTransientScrollbar = (pageKey: string) => {
  const [visible, setVisible] = useState(true)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const reveal = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current)
    setVisible(true)
    timer.current = setTimeout(() => setVisible(false), 1500)
  }, [])

  useEffect(() => {
    reveal()
    return () => {
      if (timer.current !== null) clearTimeout(timer.current)
    }
  }, [pageKey, reveal])

  return { reveal, visible }
}
