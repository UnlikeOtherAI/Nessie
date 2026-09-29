import { useEffect, useState } from 'react'

/**
 * The current time, re-read every `intervalMs`, for labels that age while a
 * screen stays open ("waiting 5h", "updated 2 min ago").
 */
export const useNow = (intervalMs: number): number => {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs)
    return () => window.clearInterval(timer)
  }, [intervalMs])
  return now
}
