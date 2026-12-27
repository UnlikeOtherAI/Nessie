import { publishMessageEnvelope } from '@nessie/runtime'
import { parseThreadId, personalAssistantHomeKey } from '@nessie/schemas'
import { ensureDefaultThread } from '@nessie/team-admin'

import { createAgentMessage } from '../execute/agent-message.js'
import { applyRunReplyBookkeeping } from '../execute/lifecycle.js'
import { publishMessageCreated } from '../execute/realtime.js'
import type { RunContext } from '../execute/types.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveRunTeamId } from './access.js'
import { buildRealtimeScopesForChannel } from './message-destination.js'

/**
 * The in-chat connect-or-grant request a personal provider tool raises when
 * the person has no usable account or lacks a permission — Google's
 * `google_scope_request` and Microsoft's `microsoft_scope_request` cards, one
 * flow for both (docs/standards/google-workspace.md, microsoft-365.md).
 */

type ScopeRequestCard = { kind: string; capabilityId: string; remedy: 'connect' | 'grant' }

/**
 * Post a connect or permission card into the owner's own Personal Assistant
 * conversation in the run's team, and say whether it landed.
 *
 * A card is addressed to its person — it names their missing account and its
 * button opens their own settings — so it never lands in a shared room
 * (docs/standards/disclosure-boundaries.md → "A requested share is the room's
 * own content"). It is server-authored, written by the assistant that
 * conversation belongs to, and carries no basis: the conversation's one
 * reader is the owner, whose own account it names.
 */
const postCardInOwnersConversation = async (
  context: BuiltinToolRuntimeContext,
  input: { card: ScopeRequestCard; content: string; ownerUserId: string },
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
      metadata: { card: input.card },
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
 * One card per run for one request. A run that meets the same gap again points
 * at the card already raised: `post` runs once, and every later call for the
 * same card waits for that one answer. A write that failed is forgotten, so the
 * next call tries again.
 *
 * A missing account is one gap whatever needed it: a calendar read and then a
 * mail read raise one Connect button, which opens the same settings page. A
 * missing permission is one gap per permission.
 */
const raiseOnce = (
  runContext: RunContext,
  card: ScopeRequestCard,
  post: () => Promise<boolean>,
): Promise<boolean> => {
  const raised = runContext.providerCardsRaised ??= new Map()
  const key = card.remedy === 'connect' ? `${card.kind}:connect` : `${card.kind}:${card.capabilityId}`
  const earlier = raised.get(key)
  if (earlier) return earlier
  const posting = post()
  raised.set(key, posting)
  void posting.catch(() => {
    raised.delete(key)
  })
  return posting
}

/**
 * Raise the request and return the words the model should say.
 *
 * The card is server-authored — the capability id and the remedy come from
 * the tool that failed, never from model output. It lands only where its
 * person alone reads it: in the owner's own room (their assistant DM, a home
 * whose sole reader they are) it is written like the run's own reply, through
 * the one stamped write, beside the answer; anywhere else it goes to the
 * owner's own Personal Assistant conversation and the answer in the room says
 * the connection has to happen privately first. The caller has already put
 * the owner's `user` scope in the run's basis: the words name their missing
 * account, so on a run nobody is live in they stay the owner's.
 */
export const requestProviderCapability = async (
  context: BuiltinToolRuntimeContext,
  input: {
    ask: string
    card: ScopeRequestCard
    ownerUserId: string
    providerName: string
    remedy: 'connect' | 'grant'
    /** The page that fixes it, as the link the reader presses (`settings-links.ts`). */
    settingsLink: string
  },
): Promise<string> => {
  const connect = input.remedy === 'connect'
  const content = connect
    ? `Connect your ${input.providerName} account so I can ${input.ask}.`
    : `I need permission to ${input.ask} before I can do that.`
  const runContext = context.runContext
  if (!runContext) {
    return `${content} Open ${input.settingsLink} to ${connect ? 'connect it' : 'grant it'}.`
  }
  if (runContext.soleReaderUserId !== input.ownerUserId) {
    const posted = await raiseOnce(runContext, input.card, () => postCardInOwnersConversation(context, {
      card: input.card,
      content: connect
        ? `Connect your ${input.providerName} account so ${runContext.agent.name} can ${input.ask}.`
        : `${runContext.agent.name} needs permission to ${input.ask}.`,
      ownerUserId: input.ownerUserId,
    }))
    return posted
      ? `${content} That happens privately: I have put a ${connect
        ? `Connect ${input.providerName} button` : `button to your ${input.providerName} settings`} `
        + 'in your conversation with your Personal Assistant. Do it there, then ask me again here.'
      : `${content} That happens privately: open ${input.settingsLink} to ${connect ? 'connect it' : 'grant it'}, `
        + 'then ask me again here.'
  }
  await raiseOnce(runContext, input.card, async () => {
    const message = await createAgentMessage(context.prisma, runContext, {
      agentId: context.agentId,
      content,
      metadata: { card: input.card },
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
    return true
  })
  return connect
    ? `${content} I have put a Connect ${input.providerName} button in the chat.`
    : `${content} I have put a button to your ${input.providerName} settings in the chat.`
}
