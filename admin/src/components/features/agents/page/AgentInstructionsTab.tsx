import type { UseQueryResult } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { AgentDocumentsResponse } from '@nessie/schemas'
import type { AgentRecord } from '../../../../lib/api-client'
import { Notice } from '../../../primitives/Notice'
import { PageBody, Section } from '../../../shared/PageBody'
import { AgentDocumentsTab } from '../AgentDocumentsTab'
import { AgentInstructionsField, AgentMannerFields } from './AgentConfigFields'
import { BuiltInAgentNote } from './BuiltInAgentNote'
import type { AgentConfigForm } from './useAgentConfigForm'

type AgentInstructionsTabProps = {
  agent: AgentRecord
  builtIn: boolean
  canEdit: boolean
  /** Absent for a built-in agent, whose document read is closed. */
  documents?: UseQueryResult<AgentDocumentsResponse>
  form: AgentConfigForm
}

/**
 * Instructions: what the agent is told. Its `AGENTS.md` and its manner
 * (`personality.md`) are fields of the page's form, saved with Settings; its
 * other documents are the same Knowledge workspace the Finder opens.
 */
export const AgentInstructionsTab = ({
  agent,
  builtIn,
  canEdit,
  documents,
  form,
}: AgentInstructionsTabProps) => {
  const { t } = useTranslation('agentPage')
  const space = documents?.data?.space
  // Documents can be narrower than the agent: a reader who cannot open the
  // agent's own space sees that, never its instructions by another road.
  if (!builtIn && space && !space.canRead) {
    return (
      <PageBody>
        <Notice tone="neutral">
          {t('instructions.noDocumentAccess')}
        </Notice>
      </PageBody>
    )
  }
  const readOnly = builtIn || !canEdit
  const core = documents?.data?.core

  return (
    <PageBody>
      {builtIn ? <BuiltInAgentNote /> : null}
      {core?.state === 'oversized' ? (
        <Notice tone="warning">
          {t('instructions.overTokenLimit', { estimated: core.estimatedTokens, limit: core.tokenBudget ?? t('instructions.allowed') })}
        </Notice>
      ) : null}
      <AgentInstructionsField form={form} readOnly={readOnly} />
      <AgentMannerFields form={form} readOnly={readOnly} />
      {agent.todosEnabled ? (
        <Section description={t('instructions.checklistsDescription')} title={t('instructions.checklists')}>
          <Link className="text-sm text-[color:var(--lnk)] hover:underline" to={`/admin/agents/${agent.id}?tab=todos`}>
            {t('instructions.openTodos')}
          </Link>
        </Section>
      ) : null}
      {builtIn ? null : (
        <Section
          description={t('instructions.documentsDescription')}
          title={t('instructions.documents')}
        >
          <div className="h-[min(70dvh,640px)] min-h-[360px] overflow-hidden rounded-[var(--radius-md)] border border-[color:var(--sep)]">
            <AgentDocumentsTab agent={agent} />
          </div>
        </Section>
      )}
    </PageBody>
  )
}
