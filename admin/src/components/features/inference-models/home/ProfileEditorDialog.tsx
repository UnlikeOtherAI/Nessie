import { useTranslation } from 'react-i18next'

import { useProfileEditor, type ProfileEditorTarget } from './useProfileEditor'
import type { AgentModelOption } from '../../../../lib/api-client'
import { Switch } from '../../../primitives/Switch'
import { Dialog } from '../../../shared/Dialog'
import { FormActions, FormError } from '../../../shared/FormActions'
import { FormField } from '../../../shared/FormField'
import { Input, Textarea } from '../../../shared/FormControls'
import { QueryState, type QueryStateProps } from '../../../shared/QueryState'
import { SaveStatus } from '../../../shared/SaveStatus'
import { ModelCombobox } from '../../agents/designer/ModelCombobox'
import type { ProfileEdit, ProfileModelOption } from './ModelProfilesScreen'

/** What the dialog opened onto: a profile of the organisation's, or a new one to create. */
export type { ProfileEditorTarget } from './useProfileEditor'

const asOption = (option: ProfileModelOption): AgentModelOption => ({ ...option, source: 'ledger' })

/**
 * One profile's editor. A profile that exists saves as it changes
 * (docs/standards/design-system.md → "Settings save as they change"): a typed
 * field after a pause or when it is left, the model when it is
 * chosen, the switch when it is pressed — the whole profile each time, since
 * that is what the route takes — and the dialog only closes. A new profile
 * does not exist until **Create profile**.
 */
export const ProfileEditorDialog = ({ editor, modelQuery, models, onClose, onSave }: {
  editor: ProfileEditorTarget
  modelQuery: QueryStateProps['query'] | undefined
  models: ProfileModelOption[]
  onClose: () => void
  /** Writes the profile; rejects with the server's refusal. */
  onSave: (draft: ProfileEdit, id?: string) => Promise<unknown>
}) => {
  const { t } = useTranslation('aiModels')
  const { t: commonT } = useTranslation('common')
  const { draft, creating, change, create, existing, flush, refusal, complete, retry, state }
    = useProfileEditor(editor, onClose, onSave)
  const options = models.map(asOption)
  const selected = draft.model
    ? options.find((option) => option.provider === draft.provider && option.model === draft.model)
      ?? asOption({
        displayName: draft.model, model: draft.model, provider: draft.provider, providerDisplayName: draft.provider,
      })
    : null
  const typed = (field: 'dataHandling' | 'intendedUses' | 'latencyExpectation' | 'limitations' | 'name') => ({
    disabled: creating,
    onBlur: flush,
    onChange: (event: { target: { value: string } }) => change({ [field]: event.target.value }, 'rest'),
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
          if (existing) flush()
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
        {!editor.multiStage && modelQuery && (modelQuery.isLoading || modelQuery.isError) ? (
          <QueryState className="py-2" errorLabel={t('plan.catalogueUnavailable')}
            loadingLabel={t('plan.loading')} query={modelQuery} retryLabel={t('profiles.editor.reloadModels')}>
            {() => null}
          </QueryState>
        ) : (
          <FormField
            help={editor.multiStage ? t('profiles.editor.multiStage') : t('profiles.editor.modelHelp')}
            id="profile-model"
            label={t('profiles.editor.model')}
            required
          >
            <ModelCombobox
              disabled={creating || editor.multiStage}
              emptyLabel={t('profiles.editor.noModelMatches')}
              id="profile-model"
              onSelect={(option) => change({ model: option.model, provider: option.provider }, 'now')}
              options={options}
              placeholder={t('profiles.editor.chooseModel')}
              value={selected}
            />
          </FormField>
        )}
        <FormField help={t('profiles.editor.whenHelp')} label={t('profiles.editor.when')}>
          <Textarea disabled={creating} onBlur={flush}
            onChange={(event) => change({ guidance: event.target.value }, 'rest')} rows={3}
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
            disabled={creating}
            label={t(draft.enabled ? 'profiles.editor.offerOff' : 'profiles.editor.offerOn')}
            onChange={(enabled) => change({ enabled }, 'now')}
          />
        </div>
        {existing ? (
          <>
            <SaveStatus error={refusal} onRetry={retry} state={state} />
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
              <button className="admin-button admin-button-primary" disabled={creating || !complete}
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
