import { useEffect, useState } from 'react'

import { useAutosave } from '../../../hooks/useAutosave'

const same = (left: unknown, right: unknown): boolean => JSON.stringify(left) === JSON.stringify(right)

/**
 * A crew, a place or a van as it is being changed: what was typed or chosen
 * shows at once and saves by itself, and what somebody else changes meanwhile
 * shows in every field the reader is not in the middle of.
 */
export const useResourceDraft = <Row extends object>(row: Row, send: (patch: Partial<Omit<Row, 'id'>>) => Promise<unknown>) => {
  type Patch = Partial<Omit<Row, 'id'>>
  const [draft, setDraft] = useState<Partial<Row>>({})
  const autosave = useAutosave<Patch>(send, (patch) => setDraft((current) =>
    Object.fromEntries(Object.entries(current).filter(([name]) => !(name in patch))) as Partial<Row>))
  // Once the row says what was typed, the row is what is shown.
  useEffect(() => setDraft((current) => {
    const left = Object.entries(current).filter(([name, value]) => !same(value, row[name as keyof Row]))
    return left.length === Object.keys(current).length ? current : Object.fromEntries(left) as Partial<Row>
  }), [row])
  return {
    value: { ...row, ...draft },
    /** A choice saves at once; what is typed saves when the typing rests. */
    set: (patch: Patch, typed = false) => {
      setDraft((current) => ({ ...current, ...patch }))
      if (typed) autosave.saveAfterRest(patch)
      else autosave.save(patch)
    },
    flush: autosave.flush, state: autosave.state, retry: autosave.retry,
  }
}
