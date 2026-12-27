import type { AgentMention } from '@nessie/schemas'

/**
 * A composer whose message goes somewhere other than the thread on screen
 * hands each attempt to a `deliver` route (`useChannelComposer`): a run's own
 * steer route, or the conversation an agent home's first message opens.
 *
 * The attempt keeps its key, so a retry is the same request. A route that
 * opens a conversation for it says so through `rememberThread` before the
 * message is sent; the retry then arrives with that `threadId`, a reload
 * included, and says the message there instead of opening a second one.
 */
export type ComposerDelivery = {
  agentMentions: AgentMention[]
  channelMentionUserIds?: string[]
  attachmentIds: string[]
  clientMessageId: string
  content: string
  explicitGoalIntent?: true
  nativeBrowserClientId?: string
  nativeBrowserInstallationId?: string
  kelpieDeviceId?: string
  threadId?: string
  rememberThread: (threadId: string) => Promise<void>
}

/**
 * Thrown by a `deliver` route that failed before any message could have been
 * sent — the conversation a first message needs was not opened. Its message is
 * the sentence to show: there is nothing to replay, so the draft unlocks.
 */
export class MessageNotSentError extends Error {}
