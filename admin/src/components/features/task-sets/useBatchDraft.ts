import { useLayoutEffect, useRef } from 'react'
import { useDraft } from '../../../hooks/useDraft'
import { readStoredString, removeStored } from '../../../lib/draft-storage'
import { isCurrentTeamContent, readTeamContentContext } from '../../../lib/team-content-context'

/** Only the form that submitted a new job or item may navigate or close on success. */
export function useBatchDraft<T>(key: string | null, initial: T) {
  const { draft, setDraft, clear, saveError } = useDraft(key, { initial })
  const context = readTeamContentContext()
  const active = useRef<string | null | undefined>(undefined)
  useLayoutEffect(() => {
    active.current = key
    return () => { active.current = undefined }
  }, [key])
  const accept = (submitted: T, settled: T = submitted) => {
    if (!isCurrentTeamContent(context)) return false
    if (active.current !== key) {
      // Back flushed the draft. A fresh editor may already have changed it.
      if (key && readStoredString(key) === JSON.stringify(submitted)) removeStored(key)
      return false
    }
    clear(settled)
    return true
  }
  return { draft, setDraft, saveError, accept }
}
