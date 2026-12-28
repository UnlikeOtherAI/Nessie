import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { AgentConversationRecord } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ChannelHeader } from '../../src/components/features/channels/ChannelHeader'
import { useConversationTitleEdit } from '../../src/components/features/channels/useConversationTitleEdit'
import { useConversation } from '../../src/facades/threads/conversation'
import type { AgentRecord } from '../../src/lib/api-client'
import { activateTeamContent } from '../../src/lib/team-content-context'

const scenario = new URLSearchParams(location.search).get('rename')
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
activateTeamContent({ apiOrigin: location.origin, userId: 'owner', organizationId: 'fixture', teamId: 'fixture' })
let saved = {
  id: 'conversation-1', title: 'Channel with agent', agentId: 'agent-1', isGeneral: false, startedByUserId: 'owner',
} as AgentConversationRecord
const path = '/api/v1/agents/threads/' + saved.id
let release!: () => void
const pending = new Promise<void>(resolve => { release = resolve })
const writes: string[] = []
Object.assign(window, { __conversationRename: { writes, release } })

// Only the conversation record lives in this tab. No real read or write leaves the fixture.
const api = {
  get: async (url: string) => {
    if (url !== path + '/conversation') throw new Error('Unexpected conversation read')
    return saved
  },
  patch: async (url: string, { title }: { title: string }) => {
    if (url !== path) throw new Error('Unexpected conversation rename')
    writes.push(title)
    if (scenario === 'retry' && writes.length === 1) throw new Error('Offline')
    if (scenario === 'hold' && writes.length === 1) await pending
    saved = { ...saved, title }
    return saved
  },
} as unknown as ApiClient

const Header = () => {
  const { data: record = saved } = useConversation(saved.id)
  const editor = useConversationTitleEdit(record)
  return (
    <div data-testid="channel-header-real">
      <ChannelHeader
        activeCall={null}
        activeChannel={null}
        boundAgents={[{ id: 'agent-1' } as AgentRecord]}
        callEligible={false}
        callStarting={false}
        channelUsers={[]}
        chatToolAgents={[]}
        conversationAgent={null}
        onOpenRoute={() => undefined}
        hideConversations={false}
        conversation={{ eyebrow: 'Project room', title: record.title }}
        conversationRename={{ conversation: record, editing: editor.editing,
          viewerUserId: 'owner', viewerCanManageChannel: false, onRename: editor.start }}
        externalAgentIdentity={null}
        isExternalAgentConversation={false}
        isPersonalAssistantConversation={false}
        personalAssistantPresenceCount={0}
        joinPending={false}
        onCallButton={() => undefined}
        onJoin={() => undefined}
        onOpenChatTool={() => undefined}
        onOpenDetails={() => undefined}
        onOpenMembers={() => undefined}
        onToggleSearch={() => undefined}
        searchOpen={false}
        titleFavorite={null}
        voiceCallActive={false}
        voiceCallSupported={false}
      />
    </div>
  )
}

export const ConversationHeaderFixture = () => (
  <QueryClientProvider client={queryClient}>
    <ApiClientProvider client={api}>
      <Header />
    </ApiClientProvider>
  </QueryClientProvider>
)
