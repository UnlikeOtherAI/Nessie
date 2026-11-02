import type { UseQueryResult } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { AgentDocumentsResponse } from '@nessie/schemas'
import type { AgentRecord } from '../../../../lib/api-client'
import { Notice } from '../../../primitives/Notice'
import { Disclosure } from '../../../shared/Disclosure'
import { PageBody, Section } from '../../../shared/PageBody'
import { SettingsGroup, SettingsLinkRow } from '../../../shared/SettingsRows'
import { AgentDocumentsTab } from '../AgentDocumentsTab'
import { AgentInstructionsField, AgentMannerFields } from './AgentConfigFields'
import { AgentSaveLine } from './AgentSaveLine'
import { BuiltInAgentNote } from './BuiltInAgentNote'
import { QueryState } from '../../../shared/QueryState'
import { Skeleton } from '../../../primitives/Skeleton'
import { AgentCoreRestore } from './AgentCoreRestore'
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
 * (`personality.md`) are fields of the page's form, each saved when typing
 * rests or the field is left; its other documents are the same Knowledge
 * workspace the Finder opens.
 */
export const AgentInstructionsTab = ({
  agent,
  builtIn,
  canEdit,
  documents,
  form,
}: AgentInstructionsTabProps) => {
  const { t } = useTranslation('agentPage')
  const { t: setupT } = useTranslation('agentSetup')
  const { t: common } = useTranslation('common')
  if (!builtIn && documents && (documents.isError || documents.isPending || documents.isPlaceholderData)) {
    return <PageBody>{documents.isError
      ? <QueryState errorLabel={t('instructions.loadError')} loadingLabel={common('loading')} query={documents}>
          {() => null}
        </QueryState>
      : <Skeleton variant="detail" />}</PageBody>
  }
  if (documents?.data?.core?.state === 'restore_required') {
    return <AgentCoreRestore agentId={agent.id} core={documents.data.core} />
  }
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
  if (!builtIn && !documents?.data?.coreDocuments) {
    return <PageBody><Notice role="alert" tone="danger">{t('instructions.loadError')}</Notice></PageBody>
  }
  const readOnly = builtIn || !canEdit
  const core = documents?.data?.core

  return (
    <PageBody>
      <div className="agent-form-terse settings-content-stack">
        {readOnly ? null : <AgentSaveLine form={form} />}
        {builtIn ? <BuiltInAgentNote /> : null}
        {core?.state === 'oversized' ? (
          <Notice tone="warning">
            {t('instructions.overTokenLimit')}
          </Notice>
        ) : null}
        <SettingsGroup title={setupT('advancedForm.behaviour')}>
          <div className="settings-group-inset grid gap-4">
            <AgentInstructionsField form={form} readOnly={readOnly} />
            <Disclosure label={setupT('advancedForm.more')}>
              <AgentMannerFields form={form} readOnly={readOnly} />
            </Disclosure>
          </div>
          {agent.todosEnabled ? (
            <SettingsLinkRow
              description={t('instructions.checklistsDescription')}
              title={t('instructions.checklists')}
              to={`/admin/agents/${agent.id}?tab=todos`}
            />
          ) : null}
        </SettingsGroup>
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
      </div>
    </PageBody>
  )
}
