import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiClientError } from '@nessie/client-core'
import { useAutosave, type AutosaveState } from '../../../hooks/useAutosave'

export type KnowledgeConflictCode =
  | 'KNOWLEDGE_FILE_VERSION_CONFLICT'
  | 'KNOWLEDGE_PAGE_REVISION_CONFLICT'

export const isKnowledgeConflict = (
  error: unknown,
  code: KnowledgeConflictCode,
): boolean => error instanceof ApiClientError && error.code === code

/**
 * Runs `onSeal` on unmount when `shouldSeal()` is true, keeping the latest
 * callback in a ref so the unmount effect registers once.
 */
export const useSealOnLeave = (
  shouldSeal: () => boolean,
  onSeal: () => void,
) => {
  const handlers = useRef({ onSeal, shouldSeal })
  handlers.current = { onSeal, shouldSeal }
  useEffect(() => () => {
    if (handlers.current.shouldSeal()) handlers.current.onSeal()
  }, [])
}

/**
 * Shared conflict-tracking and seal-on-leave autosave harness for versioned
 * Knowledge editors (Markdown file editor, folder settings, HTML workbench).
 */
export const useVersionedAutosave = <TPatch extends { version?: true }>({
  conflictCode,
  onConflict,
  onSave,
  sealPatch,
}: {
  conflictCode: KnowledgeConflictCode
  onConflict: (error: unknown) => void
  onSave: (patch: TPatch) => Promise<void | boolean>
  sealPatch?: () => TPatch
}): {
  clearConflict: () => void
  conflict: boolean
  flush: () => void
  markDirty: () => void
  retry: () => void
  save: (patch: TPatch) => void
  saveAfterRest: (patch: TPatch, delayMs?: number) => void
  seal: () => void
  state: AutosaveState
} => {
  const [conflict, setConflict] = useState(false)
  const unsealed = useRef(false)
  const onConflictRef = useRef(onConflict)
  onConflictRef.current = onConflict
  const sealPatchRef = useRef(sealPatch)
  sealPatchRef.current = sealPatch

  const autosave = useAutosave<TPatch>(onSave, (_patch, error) => {
    if (!isKnowledgeConflict(error, conflictCode)) return
    setConflict(true)
    onConflictRef.current(error)
  })

  const markDirty = useCallback(() => {
    unsealed.current = true
    setConflict(false)
  }, [])

  const clearConflict = useCallback(() => setConflict(false), [])

  const seal = useCallback(() => {
    const build = sealPatchRef.current
    if (!build) return
    autosave.flush()
    unsealed.current = false
    autosave.save(build())
  }, [autosave])

  useSealOnLeave(() => unsealed.current, seal)

  return {
    clearConflict,
    conflict,
    flush: autosave.flush,
    markDirty,
    retry: autosave.retry,
    save: autosave.save,
    saveAfterRest: autosave.saveAfterRest,
    seal,
    state: autosave.state,
  }
}
