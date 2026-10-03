import { KnowledgeProvider, useKnowledge } from '../knowledge/KnowledgeProvider'
import { KnowledgeWorkspace } from '../knowledge/KnowledgeWorkspace'
import { useAgentDocuments } from '../../../facades/agents/hooks'
import type { AgentRecord } from '../../../lib/api-client'
import { Notice } from '../../primitives/Notice'
import { Pill } from '../../primitives/Pill'
import { EmptyState } from '../../shared/EmptyState'
import { QueryState } from '../../shared/QueryState'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import type { AgentDocumentsResponse } from '@nessie/schemas'
import { AgentKnowledgeTabs } from './AgentKnowledgeTabs'

const ProjectedCoreDocuments = ({
  documents,
}: {
  documents: NonNullable<AgentDocumentsResponse['projectedCoreDocuments']>
}) => {
  const { t } = useTranslation('agents')
  return (
  <div className="h-full overflow-y-auto p-4">
    <Notice size="sm" tone="neutral">
      {t('documents.projectedReadOnly')}
    </Notice>
    <div className="mt-4 space-y-4">
      {documents.map((document) => (
        <section className="rounded-lg border border-[color:var(--sep)] bg-[color:var(--surface)]" key={document.role}>
          <h3 className="border-b border-[color:var(--sep)] px-4 py-3 text-sm font-semibold">
            {document.filename}
          </h3>
          <pre className="whitespace-pre-wrap break-words px-4 py-3 text-sm text-[color:var(--tx2)]">
            {document.markdown || t('documents.empty')}
          </pre>
        </section>
      ))}
    </div>
  </div>
  )
}

const AgentDocumentsTeam = ({
  agentId,
  core,
}: {
  agentId: string
  core?: { estimatedTokens: number; state: 'active' | 'oversized'; tokenBudget?: number }
}) => {
  const { t } = useTranslation('agents')
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const { selectedSpace, spacesLoaded, spacesLoadFailed } = useKnowledge()

  if (spacesLoadFailed) {
    return <EmptyState>{t('documents.spaceUnavailable')}</EmptyState>
  }
  if (!spacesLoaded || !selectedSpace) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-[color:var(--tx3)]">
        {t('documents.loading')}
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-b border-[color:var(--sep)] p-3">
        <Notice className="flex flex-wrap items-center gap-2" size="sm" tone="warning">
          <span>
            {core?.state === 'oversized'
              ? t('documents.overTokenLimit', { estimated: core.estimatedTokens, limit: core.tokenBudget })
              : t('documents.guidance')}
          </span>
          {!selectedSpace.canWrite ? <Pill tone="warning">{t('documents.readOnly')}</Pill> : null}
        </Notice>
      </div>
      <div className="min-h-0 flex-1">
        <KnowledgeWorkspace
          canManageSpace={isOrganizationAdmin}
          scope={{ agentId, kind: 'agent', spaceId: selectedSpace.id }}
        />
      </div>
    </div>
  )
}

const AgentDocumentsContent = ({ agent }: { agent: AgentRecord }) => {
  const { t } = useTranslation('agents')
  const documentsQuery = useAgentDocuments(agent.id)

  return (
    <QueryState
      className="flex h-full items-center justify-center"
      errorLabel={t('documents.loadFailed')}
      loadingLabel={t('documents.loading')}
      query={documentsQuery}
    >
      {() => {
        const space = documentsQuery.data?.space
        const projected = documentsQuery.data?.projectedCoreDocuments

        if (projected) return <ProjectedCoreDocuments documents={projected} />

        if (!space) {
          return (
            <EmptyState>
              {t('documents.homeUnavailable', { name: agent.name })}
            </EmptyState>
          )
        }

        if (!space.canRead) {
          return (
            <EmptyState>
              {t('documents.noAccess')}
            </EmptyState>
          )
        }

        return (
          <KnowledgeProvider agentId={agent.id} spaceId={space.id}>
            <AgentDocumentsTeam agentId={agent.id} core={documentsQuery.data?.core} />
          </KnowledgeProvider>
        )
      }}
    </QueryState>
  )
}
import { useTranslation } from 'react-i18next'

/**
 * The agent's documents, beside its Memories (`AgentKnowledgeTabs`). A
 * built-in agent's operational reads are closed, its memories included, so it
 * keeps its code-owned files alone.
 */
export const AgentDocumentsTab = ({ agent }: { agent: AgentRecord }) => agent.systemManaged
  ? <AgentDocumentsContent agent={agent} />
  : (
    <AgentKnowledgeTabs agentId={agent.id}>
      <AgentDocumentsContent agent={agent} />
    </AgentKnowledgeTabs>
  )
