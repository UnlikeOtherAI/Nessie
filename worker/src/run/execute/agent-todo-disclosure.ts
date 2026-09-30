import type { AgentTodoScope } from '@nessie/team-admin'
import type { ConsumedSourceSink, PrivateConversationSource } from './disclosure-basis.js'

export type PrivateTodoRecallScope = { principalUserId: string; homeChannelId: string }

/** Offered private text writes set the floor for automatically assembled recall. */
export const privateTodoRecallScopeForTools = (
  scope: AgentTodoScope | null,
  homeChannelId: string,
  toolIds: ReadonlySet<string>,
): PrivateTodoRecallScope | undefined => scope?.principalUserId
  && ['todo_start', 'todo_step_update', 'todo_template_propose'].some((id) => toolIds.has(id))
  ? { principalUserId: scope.principalUserId, homeChannelId } : undefined

/** The same intrinsic lineage rule governs recall admission and private text writes. */
export const hasIntrinsicPrivateTodoSources = (
  scope: PrivateTodoRecallScope,
  sources: readonly { scopeType: string; scopeId: string }[],
  privateSources: readonly PrivateConversationSource[],
): boolean => sources.every((source) =>
  (source.scopeType === 'user' && source.scopeId === scope.principalUserId)
  || (source.scopeType === 'channel' && source.scopeId === scope.homeChannelId))
  && privateSources.every((source) =>
    source.sourceChannelId === scope.homeChannelId && source.sourceAuthorUserId === scope.principalUserId)

/** Private facts and receipts keep their owner's scope through later writes. */
export const stampAgentTodoRead = (sink: ConsumedSourceSink | undefined, scope: AgentTodoScope): void => {
  if (scope.principalUserId) sink?.add({ scopeType: 'user', scopeId: scope.principalUserId })
}

/** Only the verified owner's own home material can enter a personal template. */
export const canSaveAgentTodoTemplate = (
  sink: ConsumedSourceSink | undefined,
  scope: AgentTodoScope,
  homeChannelId: string,
): boolean => {
  if (!sink) return true
  const principal = scope.principalUserId
  if (!principal) return sink.size() === 0 && sink.privateConversationSources().length === 0
  return hasIntrinsicPrivateTodoSources({ principalUserId: principal, homeChannelId },
    sink.list(), sink.privateConversationSources())
}
