import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { useAutosave } from '../../../../hooks/useAutosave'
import { claimError } from '../../../../lib/claimed-errors'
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
  const existing = editor.id
  const stored = useRef(editor.draft)
  const revision = useRef(0)
  const autosave = useAutosave<{ draft: ProfileEdit; revision: number }>(async (patch) => {
    // Retry resends the whole profile, including the offer switch. Put those
    // values back before a subsequent edit can build on the rolled-back form.
    if (patch.revision === revision.current) setDraft(patch.draft)
    await onSave(patch.draft, existing)
    stored.current = patch.draft
  }, (patch, cause) => {
    if (patch.revision !== revision.current) return
    setRefusal(formErrorMessage(cause, t('profiles.saveFailed')))
    setDraft(stored.current)
  })
  const { clearPending, flush, saveAfterRest } = autosave

  /** The whole profile, merged into the one pending write; `now` sends it, otherwise it rests. */
  const change = (next: Partial<ProfileEdit>, mode: 'now' | 'rest') => {
    if (creating) return
    const profile = { ...draft, ...next }
    setDraft(profile)
    setRefusal(null)
    if (!existing) return
    revision.current += 1
    if (!complete(profile)) return clearPending()
    saveAfterRest({ draft: profile, revision: revision.current })
    if (mode === 'now') flush()
  }
  const create = () => {
    if (!complete(draft) || creating) return
    setCreating(true)
    setRefusal(null)
    onSave(draft).then(onClose, (cause: unknown) => {
      claimError(cause)
      setRefusal(formErrorMessage(cause, t('profiles.saveFailed')))
      setCreating(false)
    })
  }

  const state = autosave.state === 'failed' && !refusal ? 'idle' : autosave.state
  return { draft, creating, change, create, existing, flush, refusal, retry: autosave.retry, state,
    complete: complete(draft) }
}
