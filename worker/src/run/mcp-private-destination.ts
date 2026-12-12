import type { ConsumedSourceSink, PrivateConversationSource } from './execute/disclosure-basis.js'

/** The selected credential's existing ownership proof, never the agent's owner. */
export const personalMcpCredentialOwner = (input: {
  managed: boolean
  userId: string | null
  scopeType: string
  credentialSource: string
  hasCredential: boolean
}): string | null => !input.managed && input.hasCredential && input.userId
  && (input.credentialSource === 'user_override'
    || (input.scopeType === 'user' && input.credentialSource === 'instance_default'))
  ? input.userId : null

/**
 * Every private source names this person as its author. A source with an
 * unknown author is nobody's, so it never matches. Vacuously true with no
 * sources; callers that need a source say so.
 */
export const privateSourcesAuthoredBy = (
  sources: readonly PrivateConversationSource[], userId: string | null | undefined,
): boolean => Boolean(userId) && sources.every(source => source.sourceAuthorUserId === userId)

/** A shared agent may carry only the account owner's own private words into their account. */
export const blocksPrivateMcpDestination = (input: {
  agentKind: 'personal_assistant' | 'shared'
  consumedSources: ConsumedSourceSink | undefined
  ownerUserId: string | null | undefined
}): boolean => {
  const sources = input.consumedSources?.privateConversationSources() ?? []
  return input.agentKind === 'shared' && sources.length > 0
    && !privateSourcesAuthoredBy(sources, input.ownerUserId)
}
