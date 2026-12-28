import { useAutosave, useFailedFields, type AutosaveState } from '../../../../hooks/useAutosave'

type Write = () => Promise<unknown>
type FieldValue = string | readonly unknown[]
type FieldEdit = { value: FieldValue; write: Write }
type Change = Write | FieldEdit | 'add' | null
type Patch = Record<string, Change>
type Refusal = { change: Change; cause: unknown }

/**
 * One save line for a ticket's checklist or evals. A refused field stays
 * actionable while the same text or immutable link list is in the editor. A button press
 * belongs only to its own attempt: never replay an old move or removal when
 * retrying a later edit. Add always reads the current creation form.
 */
export const useTicketItemWrites = ({
  add, canAdd, onFailed, typed,
}: {
  add: Write
  canAdd: boolean
  onFailed?: () => void
  typed: Record<string, FieldValue>
}) => {
  const refusals = useFailedFields<Record<string, Refusal>>()
  const entries = Object.entries<Refusal>(refusals.failed ?? {})
  const writes = useAutosave<Patch>(async (patch, saved) => {
    const previousActions = entries.filter(([, { change }]) => typeof change !== 'object')
    if (previousActions.length) refusals.acknowledge(...previousActions.map(([key]) => key))
    let sent = false
    for (const [key, change] of Object.entries(patch)) {
      if (change) {
        const write = change === 'add' ? add : typeof change === 'function' ? change : change.write
        if (await write() !== false) sent = true
      }
      saved(key)
      refusals.acknowledge(key)
    }
    return sent
  }, (patch, cause) => {
    refusals.refuse(Object.fromEntries(Object.entries(patch).map(([key, change]) => [key, { change, cause }] as const)))
    onFailed?.()
  })

  const pending = entries.filter(([key, { change }]) =>
    change !== null && (typeof change !== 'object' || typed[key] === change.value))
  const state: AutosaveState = writes.state === 'saving' ? 'saving' : pending.length ? 'failed'
    : writes.state === 'failed' ? 'idle' : writes.state
  const retry = pending.some(([, { change }]) => change === 'add' && !canAdd)
    ? undefined : () => writes.save(Object.fromEntries(pending.map(([key, { change }]) => [key, change] as const)))

  return {
    act: (key: string, change: Write | 'add') => writes.save({ [key]: change }),
    editField: (key: string, value: FieldValue, write: Write | null, immediate = false) => {
      const save = immediate ? writes.save : writes.saveAfterRest
      save({ [key]: write ? { value, write } : null })
    },
    error: pending.at(-1)?.[1].cause,
    flush: writes.flush,
    retry,
    state,
  }
}
