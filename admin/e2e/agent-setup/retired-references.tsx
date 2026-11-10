import { useAgentIdentity } from '../../src/providers/AgentIdentityProvider'
import { ThoughtPersonRow } from '../../src/components/features/channels/ThoughtPersonRow'
import { MessageRefChip } from '../../src/components/features/channels/MessageRefChip'
import { FeedMessageRefsContext } from '../../src/components/features/channels/feed-message-refs'
import { AGENT_ID } from './fixture-data'

/** Real retained-message author and reference components over a retired identity. */
export const RetiredReferencesFixture = () => {
  const agent = useAgentIdentity(AGENT_ID)
  return <div className="mx-auto max-w-2xl p-6">
    <h1 className="mb-5 text-2xl font-semibold">Conversation history</h1>
    <ThoughtPersonRow authorAgentId={AGENT_ID} authorUserId={null} content="The research is ready."
      token={null} />
    <div className="mt-6">
      <FeedMessageRefsContext.Provider value={{ find: () => ({
        authorName: agent?.name ?? 'Agent', excerpt: 'The research is ready.',
      }) }}>
        <MessageRefChip metadata={{ messageRef: { messageId: '71000000-0000-4000-8000-000000000019' } }} />
      </FeedMessageRefsContext.Provider>
    </div>
  </div>
}
