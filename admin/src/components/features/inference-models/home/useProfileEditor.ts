import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { useAutosave } from '../../../../hooks/useAutosave'
import type { ProfileEdit } from './model-profiles'

export type ProfileEditorTarget = { draft: ProfileEdit; id?: string; multiStage: boolean }

/** A profile can be saved once it has a name and a model. */
const complete = (draft: ProfileEdit): boolean => draft.name.trim().length > 0 && draft.model.length > 0

export function useProfileEditor(
  editor: ProfileEditorTarget, onClose: () => void, onSave: (draft: ProfileEdit, id?: string) => Promise<unknown>,
) {
  const { t } = useTranslation('aiModels')
  const [draft, setDraft] = useState(editor.draft)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [reset, redraw] = useState(0)
  const existing = editor.id
  // The profile as last written, so a field left unchanged sends nothing.
  const [stored, setStored] = useState(editor.draft)
  const autosave = useAutosave<{ draft: ProfileEdit }>(async (patch) => {
    await onSave(patch.draft, existing)
    setStored(patch.draft)
  }, (_patch, cause) => {
    setRefusal(formErrorMessage(cause, t('profiles.saveFailed')))
    // Refused: the fields go back to the profile as it is stored.
    setDraft(stored)
    redraw(value => value + 1)
  })
  const { flush, saveAfterRest } = autosave

  /** The whole profile, merged into the one pending write; `now` sends it, otherwise it rests. */
  const change = (next: Partial<ProfileEdit>, mode: 'now' | 'rest' | 'onLeave') => {
    const profile = { ...draft, ...next }
    setDraft(profile)
    setRefusal(null)
    if (!existing || mode === 'onLeave' || !complete(profile)) return
    saveAfterRest({ draft: profile })
    if (mode === 'now') flush()
  }
  const leave = () => {
    if (!existing || !complete(draft)) return
    if (JSON.stringify(draft) === JSON.stringify(stored) && autosave.state !== 'failed') return
    saveAfterRest({ draft })
    flush()
  }
  const create = () => {
    if (!complete(draft) || creating) return
    setCreating(true)
    setRefusal(null)
    onSave(draft).then(onClose, (cause: unknown) => {
      setRefusal(formErrorMessage(cause, t('profiles.saveFailed')))
      setCreating(false)
    })
  }

  return { draft, creating, autosave, change, create, existing, flush, leave, refusal, reset,
    complete: complete(draft) }
}
