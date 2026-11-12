import { useCallback, useEffect, useRef, useState } from 'react'
import { isCurrentTeamContent, type TeamContentContext } from '../lib/team-content-context'
import { useTeamContentContext } from './useTeamContentContext'

/** Only the latest action in the initiating content generation may publish. */
export const useIncomingCallOperation = () => {
  const content = useTeamContentContext()
  const mounted = useRef(false)
  const sequence = useRef(0)
  const [pending, setPending] = useState<{ content: TeamContentContext; id: number } | null>(null)
  const cancel = useCallback(() => { sequence.current += 1; setPending(null) }, [])
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const begin = useCallback((showPending = true) => {
    const id = ++sequence.current
    const isCurrent = () => mounted.current && isCurrentTeamContent(content) && sequence.current === id
    setPending(showPending ? { content, id } : null)
    return {
      isCurrent,
      finish: () => { if (isCurrent()) setPending(null) },
    }
  }, [content])
  return { begin, cancel, pending: pending?.content === content && pending.id === sequence.current }
}
