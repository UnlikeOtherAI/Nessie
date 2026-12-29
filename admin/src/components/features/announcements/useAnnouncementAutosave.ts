import { useRef } from 'react'
import { useAutosave } from '../../../hooks/useAutosave'

/** Both announcement routes replace the whole record. Compare a change to the
 * last request, including queued changes. Otherwise switching back to the
 * stored value while a publish is in flight silently drops the second press. */
export const useAnnouncementAutosave = <Input extends object>(
  initial: Input,
  write: (input: Input) => Promise<unknown>,
  restore: (input: Input) => void,
) => {
  const stored = useRef(initial)
  const requested = useRef(initial)
  const autosave = useAutosave<{ input: Input }>(async ({ input }) => {
    await write(input)
    stored.current = input
  }, () => restore(stored.current))

  const save = (input: Input) => {
    const current = autosave.state === 'failed' ? stored.current : requested.current
    if (JSON.stringify(input) === JSON.stringify(current)) return
    requested.current = input
    autosave.save({ input })
  }
  const retry = () => {
    // A refusal rolled the controls back. Show the values being retried.
    restore(requested.current)
    autosave.retry()
  }
  return { save, retry, state: autosave.state }
}
