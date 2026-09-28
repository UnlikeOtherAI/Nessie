import type { GoogleCapabilityId, GoogleScopeRequestRemedy } from '@nessie/schemas'
import {
  CommsCredentialCoordinatorError,
  GmailDraftError,
} from '@nessie/team-admin'

import { createAgentMessage } from '../execute/agent-message.js'
import { applyRunReplyBookkeeping } from '../execute/lifecycle.js'
import { publishMessageCreated } from '../execute/realtime.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveEffectiveUserId } from './access.js'

/**
 * Shared plumbing for every Gmail and Calendar tool: who the call acts as, how
 * a missing permission becomes an in-chat request rather than a dead end, and
 * how a read is recorded so the reply cannot launder private mail into a
 * shared room.
 */

/**
 * The person a Google tool acts as.
 *
 * This is `effectiveUserId` in both cases, and deliberately so: an interactive
 * run carries the requester, and a scheduled run already carries its trigger's
 * captured launch-origin user (`trigger-run.ts` sets it from
 * `executionOrigin.userId`), which brings the verifiable identity and the
 * owner-revocation gate with it. So a schedule can read its owner's mailbox —
 * which is what makes "summarise my inbox each morning" work — while writes
 * stay gated separately, and an unattended send still has to be approved.
 */
export const resolveGoogleActingUserId = (
  context: BuiltinToolRuntimeContext,
): string => {
  const userId = resolveEffectiveUserId(context)
  if (!userId) {
    throw new Error(
      'I can only reach your Google account when a person asks me directly, '
        + 'or on a schedule somebody set up under their own account.',
    )
  }
  return userId
}

/**
 * Record that this run consumed the mailbox owner's private material.
 *
 * The obligation sits on the READ, in the same change as the read: an empty
 * basis means unrestricted, so a read path that forgets this publishes a
 * person's inbox to whoever can see the destination. The consequence is
 * intended — an agent that read your mail and answers in a channel produces a
 * reply only you can see, with the existing one-click share affordance.
 */
export const recordGoogleRead = (
  context: BuiltinToolRuntimeContext,
  ownerUserId: string,
): void => {
  context.consumedSources?.add({ scopeType: 'user', scopeId: ownerUserId })
}

const CAPABILITY_ASK: Record<GoogleCapabilityId, string> = {
  'gmail.read': 'read your email',
  'gmail.compose': 'write drafts and send email as you',
  'gmail.send': 'send email as you',
  'gmail.modify': 'organise your email',
  'calendar.read': 'read your calendar',
  'calendar.freebusy': 'see when you are free',
  'calendar.write': 'manage your calendar events',
  'meet.create': 'create Google Meet links',
  'contacts.read': 'look up your contacts',
}

/**
 * Post the in-chat permission request and return the words the model should
 * say. This is what makes a missing scope — or a missing Google account —
 * recoverable inside the conversation instead of a refusal the person cannot
 * act on.
 *
 * The card is server-authored — the capability id and the remedy come from
 * the tool that failed, never from model output — and it is written like the
 * run's own reply: through the one stamped write, where the run replies, and
 * announced without content when it carries a basis. The owner's `user` scope
 * enters the run's basis first, because a card can be posted before any read
 * has happened and it still names the owner's missing account or permission:
 * written unstamped it was readable by everyone in a shared room. In the
 * owner's own assistant DM the destination implies that scope, so there the
 * card carries none.
 *
 * `connect` is for a person with no usable Google connection: asking them to
 * grant a permission would send them looking for an account that does not
 * exist. Both remedies open Personal → Google (`/settings/google`), which
 * offers the first connection when there is no account and the account list
 * otherwise.
 */
export const requestGoogleCapability = async (
  context: BuiltinToolRuntimeContext,
  capabilityId: GoogleCapabilityId,
  ownerUserId: string,
  remedy: GoogleScopeRequestRemedy,
): Promise<string> => {
  recordGoogleRead(context, ownerUserId)
  const content = remedy === 'connect'
    ? `Connect your Google account so I can ${CAPABILITY_ASK[capabilityId]}.`
    : `I need permission to ${CAPABILITY_ASK[capabilityId]} before I can do that.`
  const runContext = context.runContext
  if (!runContext) {
    return `${content} Open /settings/google to ${remedy === 'connect' ? 'connect it' : 'grant it'}.`
  }
  const message = await createAgentMessage(context.prisma, runContext, {
    agentId: context.agentId,
    content,
    metadata: { card: { kind: 'google_scope_request', capabilityId, remedy } },
    role: 'assistant',
    threadId: context.run.threadId,
    ...(runContext.replyRootMessageId ? { rootMessageId: runContext.replyRootMessageId } : {}),
  })
  const reply = runContext.replyRootMessageId
    ? await applyRunReplyBookkeeping(context.prisma, runContext, message.createdAt)
    : undefined
  await publishMessageCreated(context.realtimeTransport, runContext, {
    content: message.content,
    messageId: message.id,
    role: 'assistant',
    ...(message.basis.length > 0 ? { restricted: true } : {}),
    ...(reply ? { reply } : {}),
  })
  return remedy === 'connect'
    ? `${content} I have put a Connect Google button in the chat.`
    : `${content} I have put a button to your Google settings in the chat.`
}

/**
 * Turn a credential or draft failure into words a person can act on, raising
 * the in-chat card when the remedy is connecting an account or granting a
 * permission.
 */
export const explainGoogleFailure = async (
  context: BuiltinToolRuntimeContext,
  capabilityId: GoogleCapabilityId,
  ownerUserId: string,
  error: unknown,
): Promise<never> => {
  const code = error instanceof GmailDraftError
    || error instanceof CommsCredentialCoordinatorError
    ? error.code
    : undefined
  // No usable connection: none at all, or one whose credential row is gone.
  // The read tools meet the coordinator's own codes; the draft service maps
  // both to GOOGLE_NOT_CONNECTED before they get here.
  if (
    code === 'CONNECTION_NOT_FOUND'
    || code === 'CREDENTIAL_MISSING'
    || code === 'GOOGLE_NOT_CONNECTED'
  ) {
    throw new Error(await requestGoogleCapability(context, capabilityId, ownerUserId, 'connect'))
  }
  if (code === 'SCOPE_MISSING') {
    throw new Error(await requestGoogleCapability(context, capabilityId, ownerUserId, 'grant'))
  }
  if (code === 'CAPABILITY_BLOCKED') {
    throw new Error(
      `You have switched off "${CAPABILITY_ASK[capabilityId]}" for this account. `
        + 'Turn it back on at /settings/google and ask me again.',
    )
  }
  if (code === 'NEEDS_REAUTHORIZATION') {
    throw new Error(
      'Your Google connection needs reauthorizing. Open /settings/google '
        + 'and reconnect, then ask me again.',
    )
  }
  if (code === 'AMBIGUOUS_ACCOUNT') {
    throw new Error(
      'You have more than one Google account connected. Tell me which address '
        + 'to use, or disconnect the one you do not want at /settings/google.',
    )
  }
  if (code === 'DRAFT_CHANGED') {
    throw new Error(
      'That draft changed since it was approved, so I did not send it. Ask me '
        + 'to send it again and the person will be asked to confirm the new text.',
    )
  }
  if (code === 'INVALID_MESSAGE') {
    throw new Error('That email has invalid recipients or headers. Please correct it and try again.')
  }
  if (code === 'DRAFT_NOT_SENDABLE') {
    throw new Error('That draft has already been sent or is being sent.')
  }
  if (code === 'DRAFT_NOT_FOUND') {
    throw new Error('I cannot find that draft.')
  }
  throw new Error('Google request failed.')
}
