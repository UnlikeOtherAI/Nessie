import { publishMessageEnvelope } from '@nessie/runtime'
import {
  getGoogleCapability,
  parseThreadId,
  personalAssistantHomeKey,
  type GoogleCapabilityId,
  type GoogleScopeRequestRemedy,
} from '@nessie/schemas'
import {
  CommsCredentialCoordinatorError,
  ensureDefaultThread,
  GmailDraftError,
  loadUserGoogleCommsCredential,
} from '@nessie/team-admin'

import { resolveWorkerAtRestKeyRing } from '../../at-rest-key-ring.js'

import { createAgentMessage } from '../execute/agent-message.js'
import { applyRunReplyBookkeeping } from '../execute/lifecycle.js'
import { publishMessageCreated } from '../execute/realtime.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveEffectiveUserId, resolveRunTeamId } from './access.js'
import { buildRealtimeScopesForChannel } from './message-destination.js'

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
 * person's inbox to whoever can see the destination. On the owner's own live
 * turn the answer is theirs to share, so it becomes the room's (rule 4,
 * `roomShareOf`); on a run nobody is live in — a schedule reading its owner's
 * mailbox into a shared room — it stays the owner's alone.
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
  'drive.read': 'find and read your Google Drive files',
  'docs.read': 'read your Google Docs',
  'docs.write': 'create and add to your Google Docs',
  'sheets.read': 'read your Google Sheets',
  'sheets.write': 'add and change rows in your Google Sheets',
  'slides.read': 'read your Google Slides',
}

/**
 * Post a connect or permission card into the owner's own Personal Assistant
 * conversation in the run's team, and say whether it landed.
 *
 * A card is addressed to its person — it names their missing account and its
 * button opens their own Google settings — so it never lands in a shared room
 * (docs/standards/disclosure-boundaries.md → "A requested share is the room's
 * own content"). It is server-authored, written by the assistant that
 * conversation belongs to, and carries no basis: the conversation's one
 * reader is the owner, whose own account it names.
 */
const postCardInOwnersConversation = async (
  context: BuiltinToolRuntimeContext,
  input: {
    capabilityId: GoogleCapabilityId
    content: string
    ownerUserId: string
    remedy: GoogleScopeRequestRemedy
  },
): Promise<boolean> => {
  const home = await context.prisma.channel.findFirst({
    where: {
      deletedAt: null,
      dmKey: personalAssistantHomeKey({
        organizationId: context.channel.organizationId,
        teamId: resolveRunTeamId(context),
        userId: input.ownerUserId,
      }),
      organizationId: context.channel.organizationId,
    },
    select: {
      agentBindings: { select: { agentId: true }, take: 1 },
      id: true,
      members: { select: { userId: true }, take: 2 },
      systemChannelType: true,
    },
  })
  const assistantId = home?.agentBindings[0]?.agentId
  // Only a conversation the owner alone reads: one that has somehow gained a
  // second member is no private place for their card.
  const ownersAlone = home?.members.length === 1 && home.members[0]?.userId === input.ownerUserId
  if (!home || !assistantId || !ownersAlone) return false
  const threadId = await ensureDefaultThread(context.prisma, home.id)
  const message = await context.prisma.message.create({
    data: {
      agentId: assistantId,
      content: input.content,
      metadata: { card: { kind: 'google_scope_request', capabilityId: input.capabilityId, remedy: input.remedy } },
      role: 'assistant',
      threadId: parseThreadId(threadId),
    },
    select: { id: true },
  })
  await publishMessageEnvelope(
    context.realtimeTransport,
    buildRealtimeScopesForChannel({
      channelId: home.id,
      organizationId: context.channel.organizationId,
      systemChannelType: home.systemChannelType,
    }),
    {
      channelId: home.id,
      message: { agentId: assistantId, content: input.content, id: message.id, role: 'assistant' },
      threadId,
    },
  )
  return true
}

/**
 * Raise the permission request a missing scope — or a missing Google account
 * — needs, and return the words the model should say. This is what makes it
 * recoverable instead of a refusal the person cannot act on.
 *
 * The card is server-authored — the capability id and the remedy come from
 * the tool that failed, never from model output. It lands only where its
 * person alone reads it: in the owner's own room (their assistant DM, a home
 * whose sole reader they are) it is written like the run's own reply, through
 * the one stamped write, beside the answer; anywhere else it goes to the
 * owner's own Personal Assistant conversation and the answer in the room says
 * the connection has to happen privately first. A card in a shared room used
 * to be hidden from the others only by its basis — the owner's `user` scope —
 * and a requested share (rule 4) now makes the owner's own answer in the room
 * the room's, so the card is kept out of the room instead. The owner's `user`
 * scope still enters the run first: the words name their missing account, so
 * on a run nobody is live in they stay the owner's.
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
  if (runContext.soleReaderUserId !== ownerUserId) {
    const posted = await postCardInOwnersConversation(context, {
      capabilityId,
      content: remedy === 'connect'
        ? `Connect your Google account so ${runContext.agent.name} can ${CAPABILITY_ASK[capabilityId]}.`
        : `${runContext.agent.name} needs permission to ${CAPABILITY_ASK[capabilityId]}.`,
      ownerUserId,
      remedy,
    })
    return posted
      ? `${content} That happens privately: I have put a ${remedy === 'connect' ? 'Connect Google button' : 'button to your Google settings'} `
        + 'in your conversation with your Personal Assistant. Do it there, then ask me again here.'
      : `${content} That happens privately: open /settings/google to ${remedy === 'connect' ? 'connect it' : 'grant it'}, `
        + 'then ask me again here.'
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
 * The owner's Google credential for exactly one capability, through the one
 * coordinator chokepoint: every scope that capability names must have been
 * granted at Google and the capability must not be blocked here, or the call
 * stops with the in-chat request to connect or grant before any provider
 * request is made.
 */
export const loadGoogleCredential = async (
  context: BuiltinToolRuntimeContext,
  capabilityId: GoogleCapabilityId,
  userId: string,
) => {
  try {
    return await loadUserGoogleCommsCredential(context.prisma, {
      organizationId: context.channel.organizationId,
      teamId: resolveRunTeamId(context),
      userId,
      requiredScopes: getGoogleCapability(capabilityId).scopes,
      capabilityId,
      encryptionSecret: resolveWorkerAtRestKeyRing(),
    })
  } catch (error) {
    return explainGoogleFailure(context, capabilityId, userId, error)
  }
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
