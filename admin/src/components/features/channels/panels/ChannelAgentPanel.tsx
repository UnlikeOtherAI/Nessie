import { useOpenRoute } from '../../../../navigation/useOpenRoute'

import { useTranslation } from 'react-i18next'
import type {
  AgentRecord,
  ChannelRecord,
  PersonalAssistantPresenceParticipant,
} from '../../../../lib/api-client'
import { isGlobalAgentChannel } from '../../../../facades/personal-assistant/channel-kinds'
import { useCanEditAgent } from '../../agents/agent-edit-authority'
import { useAgentDocuments } from '../../../../facades/agents/hooks'
import { isBuiltInAgent } from '../../agents/page/agent-page-tabs'
import { AgentAvailableTools } from '../../agents/AgentAvailableTools'
import { AgentIdentityBlock } from '../../agents/AgentIdentityBlock'
import { SystemAgentBanner } from '../../agents/SystemAgentBanner'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { QueryState } from '../../../shared/QueryState'
import { ChannelPersonalAssistantPresences } from './ChannelPersonalAssistantPresences'

/**
 * The Agent section of a one-to-one conversation: who this agent is, every
 * tool it can reach, and the way in to change it.
 *
 * It deliberately replaces the Agents *list* here rather than sitting beside
 * it. A conversation with one agent has no roster to browse and no reason to
 * offer "create an agent" — that card belonged to a channel, and rendering it
 * on a DM was the shared-tab mistake this split undoes.
 *
 * Identity and tools are the same `AgentIdentityBlock` and
 * `AgentAvailableTools` that `/admin/agents/:id` renders — the tools card therefore
 * carries the editor's switches and everyone else's read-only resolution
 * without a second implementation of either. Editing is a link to that page,
 * not a second designer.
 */
export const ChannelAgentPanel = ({
  activeChannel,
  agent,
  currentUserId,
  isPersonalAssistantConversation,
  personalAssistantPresences,
}: {
  activeChannel: ChannelRecord | null
  agent: AgentRecord
  currentUserId: string
  isPersonalAssistantConversation: boolean
  personalAssistantPresences: PersonalAssistantPresenceParticipant[]
}) => {
  const { t } = useTranslation('channels')
  const { t: instructionT } = useTranslation('agentPage')
  const { t: common } = useTranslation('common')
  const builtIn = isBuiltInAgent(agent)
  const documents = useAgentDocuments(builtIn ? undefined : agent.id)
  const identity = documents.data?.coreDocuments?.find(document => document.role === 'identity')
  const navigate = useOpenRoute()
  // Who may edit is the agent's ownership state, not the organization owner
  // role. A system-managed agent has no Designer to open either, which
  // `canEditAgent` already refuses.
  const canEdit = useCanEditAgent(agent)
  // A Nessie-provided agent in its own home conversation — the Personal
  // Assistant's DM, or a global agent's (the Agent Designer, the Dashboard
  // Designer) — works there as the reader. Placed in any other room it is
  // advice-only, so the banner saying otherwise stays on its home alone.
  const systemAgentHome = agent.systemManaged === true
    && (isPersonalAssistantConversation || isGlobalAgentChannel(activeChannel))

  return (
    // One column no wider than the section: a long short description is cut
    // with an ellipsis instead of pushing every card past a phone's edge.
    <div className="grid grid-cols-1 gap-4 p-5" data-testid="channel-agent-panel">
      <section className="admin-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3">
            <AgentIdentityBlock agent={agent} canEditAvatar={canEdit} />
          </div>
          <div className="flex flex-shrink-0 items-center gap-2">
            <button
              className="admin-button admin-button-secondary"
              onClick={() => void navigate(`/admin/agents/${agent.id}`)}
              type="button"
            >
              {t('agentsPanel.open')}
            </button>
            {canEdit ? (
              <button
                className="admin-button admin-button-primary"
                data-testid="channel-agent-edit"
                onClick={() => void navigate(`/admin/agents/${agent.id}?tab=settings`)}
                type="button"
              >
                {t('agentsPanel.edit')}
              </button>
            ) : null}
          </div>
        </div>

        <div className="mt-4 border-t border-[color:var(--sep)] pt-4">
          <SectionLabel>{t('agentsPanel.instructions')}</SectionLabel>
          {builtIn ? (
            <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-[color:var(--tx2)]">
              {agent.systemPrompt ?? (agent.agentKind === 'personal_assistant'
                ? t('agentsPanel.noCustomSystemPrompt') : t('agentsPanel.noSystemPrompt'))}
            </p>
          ) : (
            <QueryState errorLabel={instructionT('instructions.loadError')} loadingLabel={common('loading')}
              query={{ ...documents, isLoading: documents.isPending || documents.isPlaceholderData }}>
              {() => (
                <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-[color:var(--tx2)]">
                  {documents.data?.space?.canRead && identity
                    ? identity.markdown || t('agentsPanel.noSystemPrompt')
                    : instructionT('instructions.noDocumentAccess')}
                </p>
              )}
            </QueryState>
          )}
        </div>
      </section>

      {systemAgentHome ? <SystemAgentBanner agent={agent} /> : null}

      {/* Deliberately not inside a card: the read-only resolution renders a
          Card per tool, and a card inside a card is the nesting the content
          system forbids. The label and the rule carry the grouping instead. */}
      <section className="grid gap-3">
        <div className="border-b border-[color:var(--sep)] pb-3">
          <SectionLabel>{t('agentsPanel.tools')}</SectionLabel>
          <p className="mt-2 text-sm leading-6 text-[color:var(--tx2)]">
            {t('agentsPanel.toolsDescription', { name: agent.name })}
          </p>
        </div>
        <AgentAvailableTools agent={agent} editable={!agent.systemManaged} />
      </section>

      <ChannelPersonalAssistantPresences
        activeChannel={activeChannel}
        currentUserId={currentUserId}
        isPersonalAssistantConversation={isPersonalAssistantConversation}
        presences={personalAssistantPresences}
      />
    </div>
  )
}
