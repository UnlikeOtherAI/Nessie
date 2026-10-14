import type {
  AgentRecord,
  ChannelRecord,
  PersonalAssistantPresenceParticipant,
} from '../../../lib/api-client'
import { ChannelAutomationsPanel } from './ChannelAutomationsPanel'
import { AgentTriggerPanel } from '../agents/AgentTriggerPanel'
import { AgentTodosTab } from '../agents/todos/AgentTodosTab'
import { ChannelAgentPanel } from './panels/ChannelAgentPanel'
import { ChannelAgentsPanel } from './panels/ChannelAgentsPanel'
import { ChannelFilesPanel } from './panels/ChannelFilesPanel'
import type { ChannelTab } from './channel-tabs'

interface ChannelTabPanelsProps {
  visibleActiveTab: ChannelTab
  isConversationSurface: boolean
  isPersonalAssistantConversation: boolean
  activeChannel: ChannelRecord | null
  activeThreadId: string | null
  boundAgents: AgentRecord[]
  // The single agent this conversation is with, when there is one. Its Agent,
  // To-dos and Triggers sections all hang off it, and its presence is what
  // replaces the Agents roster with the Agent section.
  conversationAgent: AgentRecord | null
  personalAssistantPresences: PersonalAssistantPresenceParticipant[]
  currentUserId: string
  onCreateAgent: () => void
}

/**
 * Routes the conversation's non-message sections to their panel. Each section
 * is its own file: they answer different questions, and the agent-shaped ones
 * (Agent, To-dos, Triggers) render the very components `/admin/agents/:id` renders
 * rather than a channel-flavoured copy.
 */
export const ChannelTabPanels = ({
  visibleActiveTab,
  isConversationSurface,
  isPersonalAssistantConversation,
  activeChannel,
  activeThreadId,
  boundAgents,
  conversationAgent,
  personalAssistantPresences,
  currentUserId,
  onCreateAgent,
}: ChannelTabPanelsProps) => (
  <>
    {visibleActiveTab === 'automations' && activeChannel ? (
      <ChannelAutomationsPanel channelId={activeChannel.id} />
    ) : null}

    {visibleActiveTab === 'files' ? (
      <ChannelFilesPanel
        activeChannel={activeChannel}
        isConversationSurface={isConversationSurface}
        isPersonalAssistantConversation={isPersonalAssistantConversation}
      />
    ) : null}

    {visibleActiveTab === 'agent' && conversationAgent ? (
      <ChannelAgentPanel
        activeChannel={activeChannel}
        agent={conversationAgent}
        currentUserId={currentUserId}
        isPersonalAssistantConversation={isPersonalAssistantConversation}
        personalAssistantPresences={personalAssistantPresences}
      />
    ) : null}

    {visibleActiveTab === 'to-dos' && conversationAgent ? (
      <div className="flex h-full min-h-0 flex-1 flex-col" data-testid="channel-todos-panel">
        <AgentTodosTab agent={conversationAgent}
          privateHome={activeChannel?.type === 'dm' && activeChannel.visibility === 'private'
            && !activeChannel.isGroupDm && !activeChannel.dmUserId} />
      </div>
    ) : null}

    {visibleActiveTab === 'triggers' && conversationAgent ? (
      <div className="p-5" data-testid="channel-triggers-panel">
        <AgentTriggerPanel agent={conversationAgent} channelId={activeChannel?.id}
          threadId={activeThreadId ?? undefined}
          dashboardId={activeChannel?.dashboardId ?? undefined} />
      </div>
    ) : null}

    {visibleActiveTab === 'agents' ? (
      <ChannelAgentsPanel
        activeChannel={activeChannel}
        boundAgents={boundAgents}
        currentUserId={currentUserId}
        isPersonalAssistantConversation={isPersonalAssistantConversation}
        personalAssistantPresences={personalAssistantPresences}
        onCreateAgent={onCreateAgent}
      />
    ) : null}
  </>
)
