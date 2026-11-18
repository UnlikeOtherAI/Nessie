import {
  AGENT_PACKAGE_NOTE_MAX_CHARS,
  type AgentPackage,
  type AgentTemplateDetail,
} from '@nessie/schemas/agent-packages'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { useSaveAgentTemplate } from '../../../facades/agent-templates/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { Textarea } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { Section } from '../../shared/PageBody'
import { TemplateProblems } from './TemplateDialogs'

/**
 * The two notes a package carries for the moment it is added to a team
 * (docs/standards/agent-templates.md → "The two notes"): what a person has to
 * connect (`INSTALL.md`) and what the lead goes through with whoever added it,
 * its schedules included (`IMPORT.md`). Both land in the lead's documents, and
 * the page that hired it opens the first conversation.
 */
export const TemplateNotesTab = ({ detail }: { detail: AgentTemplateDetail }) => {
  const { t } = useTranslation('agentStore')
  const save = useSaveAgentTemplate(detail.key)
  const [install, setInstall] = useState(detail.draft.install ?? '')
  const [afterImport, setAfterImport] = useState(detail.draft.afterImport ?? '')
  const changed = install.trim() !== (detail.draft.install ?? '') || afterImport.trim() !== (detail.draft.afterImport ?? '')

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const next: AgentPackage = { ...detail.draft }
    // An emptied note is an absent one: a package with neither opens no first conversation.
    if (install.trim()) next.install = install.trim()
    else delete next.install
    if (afterImport.trim()) next.afterImport = afterImport.trim()
    else delete next.afterImport
    save.mutate({ package: next, revision: detail.revision })
  }

  return (
    <Section description={t('templates.notes.description')} title={t('templates.tabs.after')}>
      <form className="grid max-w-3xl gap-5" data-testid="template-notes" noValidate onSubmit={submit}>
        <FormField help={t('templates.notes.installHelp')} label={t('templates.notes.install')}>
          <Textarea data-testid="template-note-install" maxLength={AGENT_PACKAGE_NOTE_MAX_CHARS} mono
            onChange={(event) => setInstall(event.target.value)} rows={12} value={install} />
        </FormField>
        <FormField help={t('templates.notes.afterImportHelp')} label={t('templates.notes.afterImport')}>
          <Textarea data-testid="template-note-after-import" maxLength={AGENT_PACKAGE_NOTE_MAX_CHARS} mono
            onChange={(event) => setAfterImport(event.target.value)} rows={16} value={afterImport} />
        </FormField>
        {save.isError ? (
          <TemplateProblems error={save.error} message={formErrorMessage(save.error, t('templates.saveFailed'))} />
        ) : null}
        <div>
          <button className="admin-button admin-button-primary" data-testid="template-notes-save"
            disabled={!changed || save.isPending} type="submit">
            {save.isPending ? t('templates.saving') : t('templates.save')}
          </button>
        </div>
      </form>
    </Section>
  )
}
