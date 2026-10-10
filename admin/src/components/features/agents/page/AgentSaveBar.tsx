import type { AgentConfigForm } from './useAgentConfigForm'
import { useTranslation } from 'react-i18next'
import { PageFooter } from '../../../shared/PageBody'

type AgentSaveBarProps = {
  form: AgentConfigForm
  onSave: () => void
}

/**
 * The one Save for an agent's Instructions and Settings, which are one form:
 * a change on either tab is saved from either. It closes the page only while
 * there is something to save or a refusal to read — what is waiting, what
 * blocks a save, what the server said — beside Discard changes and Save.
 */
export const AgentSaveBar = ({ form, onSave }: AgentSaveBarProps) => {
  const { t } = useTranslation('agentPage')
  if (!form.isDirty && !form.saveError) return null
  const note = form.saveError ?? form.blocker ?? t('save.unsavedChanges')
  return (
    <PageFooter>
      <div className="flex flex-wrap items-center justify-between gap-3" data-testid="agent-save-bar">
        <p
          className={form.saveError
            ? 'text-sm text-[color:var(--danger-text)]'
            : 'text-sm text-[color:var(--tx2)]'}
          role={form.saveError ? 'alert' : 'status'}
        >
          {note}
        </p>
        <div className="flex items-center gap-2">
          <button
            className="admin-button admin-button-secondary"
            disabled={form.isSaving || !form.isDirty}
            onClick={form.discardDraft}
            type="button"
          >
            {t('save.discard')}
          </button>
          <button
            className="admin-button admin-button-primary"
            disabled={!form.canSave}
            onClick={onSave}
            type="button"
          >
            {form.isSaving ? t('save.saving') : t('save.saveChanges')}
          </button>
        </div>
      </div>
    </PageFooter>
  )
}
