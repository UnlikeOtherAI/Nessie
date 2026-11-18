import type { AgentTodoScope } from '@nessie/team-admin'
import type { ConsumedSourceSink, PrivateConversationSource } from './disclosure-basis.js'

type TodoSourceAgent = { id: string; parentAgentId?: string | null }
export type PrivateTodoRecallScope = {
  principalUserId: string; homeChannelId: string; agentId: string; coreAgentId: string
}

const privateTodoSourceScope = (
  principalUserId: string, homeChannelId: string, agent: TodoSourceAgent,
): PrivateTodoRecallScope => ({ principalUserId, homeChannelId, agentId: agent.id,
  coreAgentId: agent.parentAgentId ?? agent.id })

/** Offered private text writes set the floor for automatically assembled recall. */
export const privateTodoRecallScopeForTools = (
  scope: AgentTodoScope | null,
  homeChannelId: string,
  toolIds: ReadonlySet<string>,
  agent: TodoSourceAgent,
): PrivateTodoRecallScope | undefined => scope?.principalUserId
  && ['todo_start', 'todo_step_update', 'todo_template_propose'].some((id) => toolIds.has(id))
  ? privateTodoSourceScope(scope.principalUserId, homeChannelId, agent) : undefined

/** The same destination audience and private lineage rule governs recall and private writes. */
export const hasIntrinsicPrivateTodoSources = (
  scope: PrivateTodoRecallScope,
  sources: readonly { scopeType: string; scopeId: string }[],
  privateSources: readonly PrivateConversationSource[],
): boolean => sources.every((source) =>
  (source.scopeType === 'user' && source.scopeId === scope.principalUserId)
  || (source.scopeType === 'channel' && source.scopeId === scope.homeChannelId)
  // The verified home requester already reads this agent and its admitted
  // canonical instructions. Keep their scopes in the sink for every other
  // destination; this private destination implies that exact audience only.
  || (source.scopeType === 'agent' && (source.scopeId === scope.agentId || source.scopeId === scope.coreAgentId)))
  && privateSources.every((source) =>
    source.sourceChannelId === scope.homeChannelId && source.sourceAuthorUserId === scope.principalUserId)

/**
 * Whether the checklist facts a prompt carries show anything of the person's.
 * An empty inventory reads nothing private, so it stamps nothing: otherwise
 * every Personal Assistant turn carried its person's scope and could write
 * nowhere the team reads, such as the team's table.
 */
export const todoFactsShowItems = (facts: {
  activeTemplateCount: number; openInstanceCount: number; proposalDraftCount: number
}): boolean => facts.activeTemplateCount + facts.openInstanceCount + facts.proposalDraftCount > 0

/** Private facts and receipts keep their owner's scope through later writes. */
export const stampAgentTodoRead = (sink: ConsumedSourceSink | undefined, scope: AgentTodoScope): void => {
  if (scope.principalUserId) sink?.add({ scopeType: 'user', scopeId: scope.principalUserId })
}

/** A verified private destination implies its own agent audience, never another source's narrower lineage. */
export const canSaveAgentTodoTemplate = (
  sink: ConsumedSourceSink | undefined,
  scope: AgentTodoScope,
  homeChannelId: string,
  agent: TodoSourceAgent,
): boolean => {
  if (!sink) return true
  const principal = scope.principalUserId
  if (!principal) return sink.size() === 0 && sink.privateConversationSources().length === 0
  return hasIntrinsicPrivateTodoSources(privateTodoSourceScope(principal, homeChannelId, agent),
    sink.list(), sink.privateConversationSources())
}
