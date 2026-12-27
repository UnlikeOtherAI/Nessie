import {
  AGENT_PACKAGE_NOTE_MAX_CHARS,
  type AgentTemplateDetail,
} from '@nessie/schemas/agent-packages'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { useSaveAgentTemplate } from '../../../facades/agent-templates/hooks'
import { claimError } from '../../../lib/claimed-errors'
import { Textarea } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { Section } from '../../shared/PageBody'
import { templateNotes } from './template-offer'
import { TemplateOfferSave, type TemplateSave } from './TemplateOfferSave'

/**
 * The two notes a package carries for the moment it is added to a team
 * (docs/standards/agent-templates.md → "The two notes"): what a person has to
 * connect (`INSTALL.md`) and what the lead goes through with whoever added it,
 * its schedules included (`IMPORT.md`). Both land in the lead's documents, and
 * the page that hired it opens the first conversation.
 */
export const TemplateNotesTab = ({ detail }: { detail: AgentTemplateDetail }) => {
  const save = useSaveAgentTemplate(detail.key)
  // A replacement draft resets both fields. Keep the result of this tab's save above that reset.
  return <TemplateNotesEditor detail={detail} key={detail.revision} save={save} />
}

const TemplateNotesEditor = ({ detail, save }: { detail: AgentTemplateDetail; save: TemplateSave }) => {
  const { t } = useTranslation('agentStore')
  const [install, setInstall] = useState(detail.draft.install ?? '')
  const [afterImport, setAfterImport] = useState(detail.draft.afterImport ?? '')
  const changed = install.trim() !== (detail.draft.install ?? '') || afterImport.trim() !== (detail.draft.afterImport ?? '')

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!changed || save.isPending) return
    const next = templateNotes(detail.draft, install, afterImport)
    save.mutate({ package: next, revision: detail.revision }, { onError: claimError })
  }

  return (
    <Section description={t('templates.notes.description')} title={t('templates.tabs.after')}>
      <form className="grid max-w-3xl gap-5" data-testid="template-notes" noValidate onSubmit={submit}>
        <FormField help={t('templates.notes.installHelp')} label={t('templates.notes.install')}>
          <Textarea data-testid="template-note-install" disabled={save.isPending} maxLength={AGENT_PACKAGE_NOTE_MAX_CHARS} mono
            onChange={(event) => setInstall(event.target.value)} rows={12} value={install} />
        </FormField>
        <FormField help={t('templates.notes.afterImportHelp')} label={t('templates.notes.afterImport')}>
          <Textarea data-testid="template-note-after-import" disabled={save.isPending} maxLength={AGENT_PACKAGE_NOTE_MAX_CHARS} mono
            onChange={(event) => setAfterImport(event.target.value)} rows={16} value={afterImport} />
        </FormField>
        <TemplateOfferSave matches={!changed} notes revision={detail.revision} save={save} />
      </form>
    </Section>
  )
}
