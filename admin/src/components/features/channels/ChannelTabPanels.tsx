import type {
  AgentRecord,
  ChannelRecord,
  PersonalAssistantPresenceParticipant,
} from '../../../lib/api-client'
import { ChannelAutomationsPanel } from './ChannelAutomationsPanel'
import { AgentTriggerPanel } from '../agents/AgentTriggerPanel'
import { AgentTodosTab } from '../agents/todos/AgentTodosTab'
import { ChannelAgentsPanel } from './panels/ChannelAgentsPanel'
import { ChannelFilesPanel } from './panels/ChannelFilesPanel'
import type { ChannelTab } from './channel-tabs'

interface ChannelTabPanelsProps {
  visibleActiveTab: ChannelTab
  isPersonalAssistantConversation: boolean
  activeChannel: ChannelRecord | null
  activeThreadId: string | null
  boundAgents: AgentRecord[]
  // The single agent this conversation is with, when there is one. Its To-dos
  // and Triggers sections hang off it, and a conversation that has one has no
  // Agents roster.
  conversationAgent: AgentRecord | null
  personalAssistantPresences: PersonalAssistantPresenceParticipant[]
  currentUserId: string
  onOpenMessages: () => void
  onCreateAgent: () => void
}

/**
 * Routes the conversation's non-message sections to their panel. Each section
 * is its own file: they answer different questions, and the agent-shaped ones
 * (To-dos, Triggers) render the very components `/admin/agents/:id` renders
 * rather than a channel-flavoured copy.
 */
export const ChannelTabPanels = ({
  visibleActiveTab,
  isPersonalAssistantConversation,
  activeChannel,
  activeThreadId,
  boundAgents,
  conversationAgent,
  personalAssistantPresences,
  currentUserId,
  onCreateAgent,
  onOpenMessages,
}: ChannelTabPanelsProps) => (
  <>
    {visibleActiveTab === 'automations' && activeChannel ? (
      <ChannelAutomationsPanel channelId={activeChannel.id} />
    ) : null}

    {visibleActiveTab === 'files' ? (
      <ChannelFilesPanel onOpenMessages={onOpenMessages} />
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
