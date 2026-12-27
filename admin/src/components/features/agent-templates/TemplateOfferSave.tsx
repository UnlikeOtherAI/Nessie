import { useTranslation } from 'react-i18next'
import type { useSaveAgentTemplate } from '../../../facades/agent-templates/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { TemplateProblems } from './TemplateDialogs'

export type TemplateSave = ReturnType<typeof useSaveAgentTemplate>

/** A confirmation belongs to the editor that saved this revision, while its fields still match. */
export const TemplateOfferSave = ({ matches, notes, revision, save }: {
  matches: boolean
  notes?: boolean
  revision: number
  save: TemplateSave
}) => {
  const { t } = useTranslation('agentStore')
  const saved = save.isSuccess && save.data.revision === revision && matches
  return (
    <>
      {save.isError ? (
        <TemplateProblems error={save.error} message={formErrorMessage(save.error, t('templates.saveFailed'))} />
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <button className="admin-button admin-button-primary" data-testid={notes ? 'template-notes-save' : undefined}
          disabled={save.isPending || (notes && matches)} type="submit">
          {save.isPending ? t('templates.saving') : t('templates.save')}
        </button>
        {saved ? (
          <span className="text-sm text-[color:var(--tx2)]" role="status">{t('templates.saved')}</span>
        ) : null}
      </div>
    </>
  )
}
