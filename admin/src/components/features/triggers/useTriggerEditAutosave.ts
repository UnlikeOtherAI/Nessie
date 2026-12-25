import { useEffect, useRef, type SyntheticEvent } from 'react'
import { useAutosave } from '../../../hooks/useAutosave'
import type { TriggerFormState } from './trigger-config'

/** A save held back because the trigger as typed breaks a rule; the rule is shown on its field. */
export class TriggerSaveHeld extends Error {
  constructor() {
    super('The trigger is not valid yet.')
  }
}

const TYPED_INPUTS = new Set(['text', 'search', 'email', 'url', 'tel', 'number', 'password', 'time', 'date',
  'datetime-local', 'month', 'week', 'range'])

/** A control a person types into, whose value is committed on blur, Enter or a pause rather than per keystroke. */
const isTypedField = (element: EventTarget | Element | null): boolean =>
  element instanceof HTMLTextAreaElement
  || (element instanceof HTMLInputElement && TYPED_INPUTS.has(element.type))
  || (element instanceof HTMLElement && element.isContentEditable)

/**
 * A saved trigger's editor saves as it changes (docs/standards/design-system.md
 * → "Settings save as they change"): a select, switch or choice at once, a
 * typed field on blur, Enter or after a pause, so a live schedule re-arms once
 * per committed field and never per keystroke. Only a person's own change
 * saves — a field the editor corrects on its own rides along with their next
 * one. Every save sends the whole trigger as it stood when the change was made.
 */
export const useTriggerEditAutosave = ({ enabled, form, save }: {
  enabled: boolean
  form: TriggerFormState
  save: (form: TriggerFormState, signingSecret: string | undefined) => Promise<void | false>
}) => {
  // Each save carries the form it was made from, so a request queued behind
  // another never picks up a form the dialog has since closed and reset.
  const autosave = useAutosave<{ form: TriggerFormState; signingSecret: string | undefined }>(
    (patch) => save(patch.form, patch.signingSecret),
  )
  const { flush, save: saveNow, saveAfterRest } = autosave
  const seen = useRef<TriggerFormState | null>(null)
  const touched = useRef(false)
  const typing = useRef(false)
  // Native fields have no corresponding focused DOM element.
  const touchNative = (typed: boolean) => {
    touched.current = true
    typing.current = typed
  }

  useEffect(() => {
    if (!enabled) {
      seen.current = null
      return
    }
    if (seen.current === null || !touched.current) {
      seen.current = form
      return
    }
    if (seen.current === form) return
    seen.current = form
    touched.current = false
    const typed = typing.current || isTypedField(document.activeElement)
    typing.current = false
    if (typed) saveAfterRest({ form, signingSecret: undefined })
    else {
      // A typed field still waiting goes first; this save carries it too.
      flush()
      saveNow({ form, signingSecret: undefined })
    }
  }, [enabled, flush, form, saveAfterRest, saveNow])

  const touch = () => { touched.current = true }
  const formProps = {
    onBlurCapture: (event: SyntheticEvent) => { if (isTypedField(event.target)) flush() },
    onChangeCapture: touch,
    onClickCapture: touch,
    onInputCapture: touch,
    onKeyDownCapture: touch,
  }
  return { ...autosave, touchNative, held: autosave.error instanceof TriggerSaveHeld, formProps }
}
