import { useEffect, useState } from 'react'

// Long enough to outlast a double-click; short enough not to be noticed.
const FOLLOW_UP_ARM_MS = 500

export function useConfirmationDelay(open: boolean, followUp: boolean) {
  const [armed, setArmed] = useState(!followUp)
  useEffect(() => {
    if (!open || !followUp) return
    setArmed(false)
    const timer = window.setTimeout(() => setArmed(true), FOLLOW_UP_ARM_MS)
    return () => window.clearTimeout(timer)
  }, [followUp, open])
  return armed
}
