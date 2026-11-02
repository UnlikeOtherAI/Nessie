import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { useAutosave } from '../../../../hooks/useAutosave'
import type { AgentModelOption } from '../../../../lib/api-client'
import { Switch } from '../../../primitives/Switch'
import { Dialog } from '../../../shared/Dialog'
import { FormActions, FormError } from '../../../shared/FormActions'
import { FormField } from '../../../shared/FormField'
import { Input, Textarea } from '../../../shared/FormControls'
import { SaveStatus } from '../../../shared/SaveStatus'
import { ModelCombobox } from '../../agents/designer/ModelCombobox'
import type { ProfileEdit, ProfileModelOption } from './ModelProfilesScreen'

/** What the dialog opened onto: a profile of the organisation's, or a new one to create. */
export type ProfileEditorTarget = { draft: ProfileEdit; id?: string; multiStage: boolean }

const asOption = (option: ProfileModelOption): AgentModelOption => ({ ...option, source: 'ledger' })

/** A profile can be saved once it has a name and a model. */
const complete = (draft: ProfileEdit): boolean => draft.name.trim().length > 0 && draft.model.length > 0

/**
 * One profile's editor. A profile that exists saves as it changes
 * (docs/standards/design-system.md → "Settings save as they change"): a typed
 * field when it is left, the note once it has rested, the model when it is
 * chosen, the switch when it is pressed — the whole profile each time, since
 * that is what the route takes — and the dialog only closes. A new profile
 * does not exist until **Create profile**.
 */
export const ProfileEditorDialog = ({ editor, models, onClose, onSave }: {
  editor: ProfileEditorTarget
  models: ProfileModelOption[]
  onClose: () => void
  /** Writes the profile; rejects with the server's refusal. */
  onSave: (draft: ProfileEdit, id?: string) => Promise<unknown>
}) => {
  const { t } = useTranslation('aiModels')
  const { t: commonT } = useTranslation('common')
  const [draft, setDraft] = useState(editor.draft)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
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

  const options = models.map(asOption)
  const selected = draft.model
    ? options.find((option) => option.provider === draft.provider && option.model === draft.model)
      ?? asOption({
        displayName: draft.model, model: draft.model, provider: draft.provider, providerDisplayName: draft.provider,
      })
    : null
  const typed = (field: 'dataHandling' | 'intendedUses' | 'latencyExpectation' | 'limitations' | 'name') => ({
    onBlur: leave,
    onChange: (event: { target: { value: string } }) => change({ [field]: event.target.value }, 'onLeave'),
    value: draft[field],
  })

  return (
    <Dialog
      dismissDisabled={creating}
      onClose={onClose}
      open
      size="lg"
      title={t(existing ? 'profiles.editor.editTitle' : 'profiles.editor.newTitle')}
    >
      <form
        className="grid gap-4 p-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          if (existing) leave()
          else create()
        }}
      >
        <FormField
          error={existing && !draft.name.trim() ? t('profiles.editor.nameRequired') : undefined}
          label={t('profiles.editor.name')}
          required
        >
          <Input maxLength={100} required {...typed('name')} />
        </FormField>
        <FormField
          help={editor.multiStage ? t('profiles.editor.multiStage') : t('profiles.editor.modelHelp')}
          // Pinned to the combobox's own id, so the label names the control.
          id="profile-model"
          label={t('profiles.editor.model')}
          required
        >
          <ModelCombobox
            disabled={editor.multiStage}
            emptyLabel={t('profiles.editor.noModelMatches')}
            id="profile-model"
            onSelect={(option) => change({ model: option.model, provider: option.provider }, 'now')}
            options={options}
            placeholder={t('profiles.editor.chooseModel')}
            value={selected}
          />
        </FormField>
        <FormField help={t('profiles.editor.whenHelp')} label={t('profiles.editor.when')}>
          <Textarea onBlur={flush} onChange={(event) => change({ guidance: event.target.value }, 'rest')} rows={3}
            value={draft.guidance} />
        </FormField>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label={t('profiles.editor.goodFor')}>
            <Input {...typed('intendedUses')} />
          </FormField>
          <FormField label={t('profiles.editor.notFor')}>
            <Input {...typed('limitations')} />
          </FormField>
          <FormField label={t('profiles.editor.speed')}>
            <Input placeholder={t('profiles.editor.speedPlaceholder')} {...typed('latencyExpectation')} />
          </FormField>
          <FormField label={t('profiles.editor.data')}>
            <Input placeholder={t('profiles.editor.dataPlaceholder')} {...typed('dataHandling')} />
          </FormField>
        </div>
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-[color:var(--tx)]">{t('profiles.editor.offer')}</p>
            <p className="mt-0.5 text-xs text-[color:var(--tx3)]">{t('profiles.editor.offerDetail')}</p>
          </div>
          <Switch
            checked={draft.enabled}
            label={t(draft.enabled ? 'profiles.editor.offerOff' : 'profiles.editor.offerOn')}
            onChange={(enabled) => change({ enabled }, 'now')}
          />
        </div>
        {existing ? (
          <>
            <SaveStatus error={refusal} onRetry={autosave.retry} state={autosave.state} />
            <FormActions>
              <button className="admin-button admin-button-secondary" onClick={onClose} type="button">
                {commonT('close')}
              </button>
            </FormActions>
          </>
        ) : (
          <>
            <FormError>{refusal}</FormError>
            <FormActions>
              <button className="admin-button admin-button-secondary" disabled={creating} onClick={onClose}
                type="button">
                {commonT('cancel')}
              </button>
              <button className="admin-button admin-button-primary" disabled={creating || !complete(draft)}
                type="submit">
                {creating ? t('profiles.editor.creating') : t('profiles.editor.create')}
              </button>
            </FormActions>
          </>
        )}
      </form>
    </Dialog>
  )
}
