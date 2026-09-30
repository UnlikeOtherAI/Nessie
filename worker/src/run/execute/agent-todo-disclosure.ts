import type { AgentTodoScope } from '@nessie/team-admin'
import type { ConsumedSourceSink } from './disclosure-basis.js'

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
  return sink.list().every((source) =>
    (source.scopeType === 'user' && source.scopeId === principal)
    || (source.scopeType === 'channel' && source.scopeId === homeChannelId))
    && sink.privateConversationSources().every((source) =>
      source.sourceChannelId === homeChannelId && source.sourceAuthorUserId === principal)
}
