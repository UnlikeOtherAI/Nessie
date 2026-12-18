import { Prisma } from '@prisma/client'
import { channelInTeamWhere } from '@nessie/db'
import { loadLedgerIdentitySettings } from '@nessie/runtime'
import {
  ARRIVAL_WATCH_DAYS, ARRIVAL_WATCH_EVENT_TYPES, ARRIVAL_WATCH_LABEL_MAX_CHARS, ARRIVAL_WATCH_SENDERS_MAX,
  ARRIVAL_WATCH_SOURCES, arrivalWatchState, isEmailWatchSender, isSlackWatchSender, readArrivalWatch,
  type ArrivalWatch,
} from '@nessie/schemas'
import { captureScheduledLaunchOrigin, createAgentTrigger } from '@nessie/team-admin'
import { announceConversationPlaces, triggerConversationPlace } from '@nessie/team-admin/agent-source-conversation'
import { z } from 'zod'

import { resolveDelegatedRequesterUserId, runDelegatesToRequestingPerson } from './delegated-identity.js'
import { resolveLiveActingMember } from './pa-tools/access.js'
import { resolveWatchAccount } from './watch-accounts.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from './tool-types.js'

/**
 * `watch_for`, `list_watches`, `stop_watch` (docs/standards/arrival-watches.md).
 *
 * A watch is the person's own private `event` trigger in this conversation,
 * created through the same writer as every other trigger, so it shows in the
 * conversation's Triggers and on its trigger page. Only the person's live
 * turn with their own Personal Assistant sets one up: a watch reads their mail
 * or Slack and wakes with their authority. A watch for one arrival answers in
 * this conversation; a repeating one gets its own, as a repeating schedule
 * does (`placeTriggerConversation`). `config.watch` is server-owned
 * (`trigger-config-identity.ts`), so it is passed as a trusted argument and no
 * generic trigger write can add or change it.
 */

const WatchForSchema = z.object({
  label: z.string().trim().min(1).max(ARRIVAL_WATCH_LABEL_MAX_CHARS),
  instructions: z.string().trim().min(1).max(4_000),
  source: z.enum(ARRIVAL_WATCH_SOURCES),
  accountId: z.string().uuid().optional(),
  from: z.array(z.string().trim().min(1).max(320)).max(ARRIVAL_WATCH_SENDERS_MAX).optional(),
  threadId: z.string().trim().min(1).max(256).optional(),
  conversationId: z.string().trim().min(1).max(64).optional(),
  days: z.number().int().min(ARRIVAL_WATCH_DAYS.min).max(ARRIVAL_WATCH_DAYS.max).optional(),
  repeat: z.boolean().optional(),
}).strict()

const triggerLink = (id: string, label: string): string =>
  `[${label.replace(/[[\]]/g, '')}](/admin/automations/triggers/${id})`

/** The person behind this turn, refused unless it is their own live turn with their own assistant. */
const requireOwnAssistantTurn = async (context: BuiltinToolRuntimeContext, toolName: string) => {
  const requester = resolveDelegatedRequesterUserId({ interactive: context.run.interactive,
    actorType: context.actorContext.actor.actorType, actorId: context.actorContext.actor.actorId,
    effectiveUserId: context.actorContext.actionContext.effectiveUserId })
  const own = context.agentKind === 'personal_assistant' && runDelegatesToRequestingPerson({
    agentKind: context.agentKind, systemSlug: context.runContext?.agent.systemSlug,
    systemChannelType: context.channel.systemChannelType, dmKey: context.runContext?.channel.dmKey,
    organizationId: context.channel.organizationId })
  if (!requester || !own) {
    throw new Error(`${toolName} works in the person's own conversation with you, while they are asking.`)
  }
  return resolveLiveActingMember(context)
}

const normaliseSenders = (source: ArrivalWatch['source'], from: readonly string[] | undefined): string[] => {
  const senders = [...new Set((from ?? []).map((sender) => source === 'email' ? sender.toLowerCase() : sender))]
  const invalid = senders.filter((sender) => !(source === 'email' ? isEmailWatchSender : isSlackWatchSender)(sender))
  if (invalid.length) {
    throw new Error(source === 'email'
      ? `from takes email addresses or @domain; these are neither: ${invalid.join(', ')}.`
      : `from takes Slack member IDs (fromId in Slack results, like U012AB3CD); these are not: ${invalid.join(', ')}.`)
  }
  return senders
}

/**
 * What `watch_for` was asked, refused while it cannot be matched without a
 * model: an email watch names senders or a thread, a Slack watch a place or
 * senders, so no watch wakes the assistant for every message in an account.
 */
export const readWatchRequest = (args: Record<string, unknown>) => {
  const input = WatchForSchema.parse(args)
  const from = normaliseSenders(input.source, input.from)
  if (input.source === 'email' && input.conversationId) {
    throw new Error('conversationId is for Slack. For email, give from or threadId.')
  }
  if (input.source === 'email' && !from.length && !input.threadId) {
    throw new Error('Say who the email will come from (from: addresses or @domain) or which thread it answers '
      + '(threadId). Watching every email in an account would wake you for each one.')
  }
  if (input.source === 'slack' && !from.length && !input.threadId && !input.conversationId) {
    throw new Error('Say where the Slack message will arrive (conversationId or threadId) or who sends it (from).')
  }
  if (input.source === 'slack' && input.threadId && !input.conversationId) {
    throw new Error('A Slack threadId needs its conversationId.')
  }
  return { input, from }
}

export const runWatchForTool = async (
  context: BuiltinToolRuntimeContext, args: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const member = await requireOwnAssistantTurn(context, 'watch_for')
  const { input, from } = readWatchRequest(args)
  const account = await resolveWatchAccount(context, member, input.source, input.accountId)
  if (input.threadId && account.kind === 'mailbox') {
    throw new Error('An IMAP mailbox has no thread ids. Watch for the sender with from instead.')
  }
  const capture = captureScheduledLaunchOrigin({ actorContext: member.actorContext,
    ledgerSigningConfigured: loadLedgerIdentitySettings() !== null })
  if (capture.kind !== 'captured') throw new Error('Sign in again so I can watch for you while you are away.')
  const until = new Date(Date.now() + (input.days ?? ARRIVAL_WATCH_DAYS.default) * 86_400_000)
  const watch: ArrivalWatch = { version: 1, source: input.source, label: input.label,
    ...(from.length ? { from } : {}), until: until.toISOString(), repeat: input.repeat ?? false }
  const filter = { connectionId: account.id,
    ...(input.conversationId ? { conversationId: input.conversationId } : {}),
    ...(input.threadId ? { threadId: input.threadId } : {}) }
  const created = await createAgentTrigger(context.prisma, context.agentId, {
    type: 'event', name: input.label, enabled: true, conversation: watch.repeat ? 'own' : 'here',
    config: { events: [ARRIVAL_WATCH_EVENT_TYPES[input.source]], filter, prompt: input.instructions },
    targetChannelId: context.channel.id, targetThreadId: context.run.threadId,
  }, { actorContext: member.actorContext, authorUserId: member.userId, arrivalWatch: watch,
    authorUoaIdentity: member.actorContext.actionContext.uoaIdentity, launchOrigin: capture.launchOrigin })
  if (!created) throw new Error('I could not set up this watch in this conversation.')
  const place = await triggerConversationPlace(context.prisma, created.id)
  // It changes what the agent DM's list of conversations says (`conversation.updated`).
  await announceConversationPlaces(context.realtimeTransport, [place])
  const who = from.length ? ` from ${from.join(', ')}` : ''
  const where = input.threadId ? ' in that thread' : input.conversationId ? ' in that conversation' : ''
  return {
    toolName: 'watch_for',
    inputSummary: `${input.source} | ${input.label}`,
    outputPreview: [
      `Watching ${account.label}${who}${where} | watchId=${created.id} | ${triggerLink(created.id, input.label)}`,
      `Until ${watch.until}${watch.repeat ? ', waking on every match'
        : ', until you tell them about a match; a match you leave unsaid keeps it watching'}. `
        + `Unrelated arrivals cost nothing. ${place && place.threadId !== context.run.threadId
          ? `Each match wakes you in a conversation of its own (threadId=${place.threadId}) with these `
            + 'instructions. It does not see this chat, so they must stand alone.'
          : 'You will wake in this conversation with these instructions.'}`,
    ].join('\n'),
  }
}

const ownWatchesWhere = (context: BuiltinToolRuntimeContext, member: { userId: string; teamId: string }) => ({
  agentId: context.agentId, type: 'event' as const,
  targetChannel: { organizationId: context.channel.organizationId,
    ...channelInTeamWhere(member.teamId, member.userId) },
  AND: [
    { config: { path: ['watch', 'version'], equals: 1 } },
    { config: { path: ['createdByUserId'], equals: member.userId } },
  ],
})

export const runListWatchesTool = async (context: BuiltinToolRuntimeContext): Promise<ToolExecutionResult> => {
  const member = await requireOwnAssistantTurn(context, 'list_watches')
  const triggers = await context.prisma.agentTrigger.findMany({
    where: ownWatchesWhere(context, member), orderBy: { createdAt: 'desc' }, take: 50,
    select: { id: true, enabled: true, config: true },
  })
  const lines = triggers.flatMap((trigger) => {
    const watch = readArrivalWatch(trigger.config)
    if (!watch) return []
    // The same reading as the trigger record's `watchState` (`trigger-core.ts`).
    const state = arrivalWatchState({ watch })
    const shown = state === 'watching' && !trigger.enabled ? 'paused' : state
    return [`- watchId=${trigger.id} | ${shown} | ${watch.source} | until ${watch.until} | `
      + `${triggerLink(trigger.id, watch.label)}${watch.from?.length ? ` | from ${watch.from.join(', ')}` : ''}`]
  })
  return { toolName: 'list_watches', inputSummary: 'watches',
    outputPreview: lines.length ? lines.join('\n') : 'No watches.' }
}

export const runStopWatchTool = async (
  context: BuiltinToolRuntimeContext, args: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const member = await requireOwnAssistantTurn(context, 'stop_watch')
  const id = z.object({ id: z.string().uuid() }).strict().parse(args).id
  const where = { ...ownWatchesWhere(context, member), id }
  const trigger = await context.prisma.agentTrigger.findFirst({ where,
    select: { id: true, enabled: true, config: true, updatedAt: true } })
  const watch = trigger && readArrivalWatch(trigger.config)
  if (!trigger || !watch) throw new Error(`No watch of yours with id ${id}. list_watches shows them.`)
  if (watch.endedAt) {
    return { toolName: 'stop_watch', inputSummary: id, outputPreview: `“${watch.label}” has already ended.` }
  }
  const place = await triggerConversationPlace(context.prisma, trigger.id)
  // A paused watch stops too: stopping is final, pausing is not.
  const updated = await context.prisma.agentTrigger.updateMany({
    where: { ...where, updatedAt: trigger.updatedAt,
      AND: [...where.AND, { config: { equals: trigger.config ?? Prisma.JsonNull } }] },
    data: { enabled: false, config: { ...(trigger.config as Record<string, unknown>),
      watch: { ...watch, endedAt: new Date().toISOString() } } as Prisma.InputJsonValue },
  })
  if (updated.count !== 1) throw new Error('The watch changed meanwhile. Read it again with list_watches.')
  // It no longer reports there, so the agent DM's list of conversations says something else.
  await announceConversationPlaces(context.realtimeTransport, [place])
  return { toolName: 'stop_watch', inputSummary: id, outputPreview: `Stopped watching for “${watch.label}”.` }
}

export const WATCH_TOOL_RUNNERS: Readonly<Record<string,
  (context: BuiltinToolRuntimeContext, args: Record<string, unknown>) => Promise<ToolExecutionResult>>> = {
  watch_for: runWatchForTool,
  list_watches: (context) => runListWatchesTool(context),
  stop_watch: runStopWatchTool,
}
