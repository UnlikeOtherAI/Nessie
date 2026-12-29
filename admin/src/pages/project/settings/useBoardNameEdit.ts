import { useEffect, useRef, useState, type ChangeEvent, type CompositionEvent, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useAutosave } from '../../../hooks/useAutosave'
import { claimError } from '../../../lib/claimed-errors'

type NameEdit = { name: string; revision: number }
export const COLUMN_NAME_LIMIT = 80
type Options = {
  kind: 'board' | 'column'
  stored: string
  saveName: (name: string) => Promise<{ name: string }>
  onSaved: () => void
  onSaveError: (message: string) => void
}

/** A board or column name. Compare with the last receipt when the queue sends
 * the edit, since a pending rename can turn an apparent no-op into an undo. */
export const useBoardNameEdit = ({ kind, stored, saveName, onSaved, onSaveError }: Options) => {
  const { t } = useTranslation('projects')
  const limit = kind === 'board' ? 120 : COLUMN_NAME_LIMIT
  const [value, setValue] = useState(stored)
  const [missing, setMissing] = useState(false)
  const [rejected, setRejected] = useState<NameEdit | null>(null)
  const [acknowledged, setAcknowledged] = useState(false)
  const confirmed = useRef(stored)
  const revision = useRef(0)
  const editing = useRef(false)
  const focused = useRef(false)
  const composing = useRef(false)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    confirmed.current = stored
    if (!editing.current && !focused.current) setValue(stored)
  }, [stored])

  const failure = t(kind === 'board' ? 'boardSettings.saveError' : 'boardSettings.renameColumnError')
  const { saveAfterRest, clearPending, flush, state, error, retry } = useAutosave<NameEdit>(async (edit) => {
    if (edit.revision !== revision.current) return false
    if (edit.name === confirmed.current) {
      editing.current = false
      return false
    }
    try {
      const result = await saveName(edit.name)
      confirmed.current = result.name
      if (edit.revision === revision.current) {
        editing.current = false
        if (mounted.current) setAcknowledged(true)
        else onSaved()
      }
      if (!editing.current && !focused.current) setValue(result.name)
      return true
    } catch (cause) {
      if (edit.revision === revision.current) throw cause
      // A newer name is independent of the rejected one. Let it leave the queue.
      claimError(cause)
      return false
    }
  }, (edit, cause) => {
    // Switching tabs flushes the change. The page can still report a late refusal.
    if (!mounted.current) return onSaveError(formErrorMessage(cause, failure))
    editing.current = false
    setValue(confirmed.current)
    setRejected(edit)
  })

  const edit = (text: string) => {
    setValue(text)
    setAcknowledged(false)
    setMissing(false)
    setRejected(null)
    editing.current = true
    revision.current += 1
    const name = text.trim()
    if (!composing.current && name && name.length <= limit) saveAfterRest({ name, revision: revision.current })
    else clearPending()
  }
  const onChange = (event: ChangeEvent<HTMLInputElement>) => edit(event.currentTarget.value)
  const onCompositionStart = (event: CompositionEvent<HTMLInputElement>) => {
    composing.current = true
    edit(event.currentTarget.value)
  }
  const onCompositionEnd = (event: CompositionEvent<HTMLInputElement>) => {
    composing.current = false
    edit(event.currentTarget.value)
  }
  const onBlur = () => {
    focused.current = false
    if (!value.trim()) {
      editing.current = false
      setMissing(true)
    }
    setValue(editing.current ? value.trim() : confirmed.current)
    flush()
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
    event.preventDefault()
    event.currentTarget.blur()
  }
  const onRetry = () => {
    if (!rejected) return
    setValue(rejected.name)
    editing.current = true
    setRejected(null)
    retry()
  }
  const validation = missing
    ? t(kind === 'board' ? 'boardSettings.nameRequired' : 'boardSettings.columnNameRequired')
    : value.trim().length > limit ? t('boardSettings.nameLimit', { limit }) : undefined
  return {
    validation,
    status: state === 'failed' && rejected
      ? { state, onRetry, error: formErrorMessage(error, failure) } as const
      : state === 'saving' || (state === 'saved' && acknowledged) ? { state } as const : undefined,
    input: {
      onBlur, onChange, onCompositionStart, onCompositionEnd,
      onFocus: () => { focused.current = true }, onKeyDown, value,
    },
  }
}
