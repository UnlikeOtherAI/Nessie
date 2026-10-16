import { useCallback, useState } from 'react'
import { useAutosave } from './useAutosave'

/**
 * A rename in place, saved through the one autosave queue
 * (docs/standards/design-system.md → "Settings save as they change").
 *
 * `name` is what the screen shows: the new name from the moment it is
 * committed, the server's once the server's moves, and the server's again when
 * the write is refused — so a refused rename draws back by itself, and
 * `refused` keeps the name that was turned down for the sentence that says
 * why. `autosave` feeds the screen's `SaveStatus` line.
 */
export const useTitleRename = (stored: string, send: (name: string) => Promise<unknown>) => {
  const [renamed, setRenamed] = useState<string | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  const [base, setBase] = useState(stored)
  if (base !== stored) {
    setBase(stored)
    setRenamed(null)
  }
  const autosave = useAutosave<{ name: string }>((patch) => send(patch.name), (patch) => {
    setRenamed(null)
    setRefused(patch.name)
  })
  const { save } = autosave
  const rename = useCallback((next: string) => {
    setRenamed(next)
    save({ name: next })
  }, [save])
  return { autosave, name: renamed ?? stored, refused, rename }
}
