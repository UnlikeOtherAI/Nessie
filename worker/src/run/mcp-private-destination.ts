import type { ConsumedSourceSink } from './execute/disclosure-basis.js'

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

/** A shared agent may carry only the account owner's own private words into their account. */
export const blocksPrivateMcpDestination = (input: {
  agentKind: 'personal_assistant' | 'shared'
  consumedSources: ConsumedSourceSink | undefined
  ownerUserId: string | null | undefined
}): boolean => {
  const sources = input.consumedSources?.privateConversationSources() ?? []
  return input.agentKind === 'shared' && sources.length > 0
    && (!input.ownerUserId || !sources.every(source => source.sourceAuthorUserId === input.ownerUserId))
}
