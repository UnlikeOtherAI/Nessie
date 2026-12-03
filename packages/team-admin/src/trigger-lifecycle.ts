import { EXPLICIT_START_DELIVERY } from './manual-trigger-delivery.js'
import { mailRoutingTriggerWhere, withoutMailRoutingTriggers } from './mail-routing-trigger-access.js'
import { withMailRoutingDestination } from './mail-automation-destination.js'
import { validateSentryWebhookSettings } from './sentry-webhook-settings.js'
import { captureBoardResearchAuthorization, boardResearchRuleDigest, BoardResearchAuthorityError, lockBoardResearchAgent } from './board-research-authority.js'
import { enqueueBoardResearchDispatch } from './board-research-dispatch-job.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import { resolveChannelOwningTeamId } from '@nessie/db'
import { preparePrivateTicketOwnerGrantFromActor, extractTriggerEffectiveUserId, parseIntervalMinutes, parseScheduledCronConfig } from '@nessie/runtime'
import {
  buildPage,
  decodeKeysetCursor,
  HumanAuthorizationOriginSchema,
  BoardResearchAuthorizationSchema,
  isInternalEventTriggerConfig,
  resolvePageLimit,
  type AgentDoneTriggerListQuery,
  type AgentTriggerListQuery,
  type AgentTriggerRecord,
  type AgentTriggerStatus,
  type PaginationMeta,
  type ScheduledTriggerLaunchOrigin,
  type UoaSessionIdentity,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { doneOneOffScheduleWhere, liveTriggerWhere } from './trigger-done.js'
import { updateInternalEventTrigger } from './trigger-internal-event-write.js'
import { mergeTriggerConfigPreservingIdentity, stripServerOwnedTriggerConfig } from './trigger-config-identity.js'
import { approvesAsCarriedPerson, carriedWorkChanged, stampCarriedAuthority } from './trigger-carried-authority.js'
import { TriggerConfigRefusalError } from './trigger-config-refusal.js'
import {
  DOCUMENT_TRIGGER_NEEDS_A_PERSON,
  documentChangedConfigAsInput,
  mergeDocumentConfigPatch,
  resolveDocumentChangedTrigger,
} from './trigger-document-config.js'
import { mergeTicketConfigPatch, resolveTicketChangedTrigger, ticketChangedConfigAsInput } from './trigger-ticket-config.js'
import { acquireAgentTodoAgentLock } from './agent-todo-lock.js'
import { ensureWebhookConfig, extractWebhookApiKey, isJsonRecord, mapTriggerRecord, normalizeNextRunAt, resolveExecutionTarget, TRIGGER_ADMIN_AUDIENCE } from './trigger-core.js'
import { validateTodoTemplateTriggerConfig } from './trigger-create.js'
import type { StandingPolicyActor } from '@nessie/executor-manage'
import {
  applyTriggerEditToStandingPolicyInTransaction,
  type StandingPolicyTriggerEditEffect,
} from './standing-policy-trigger-edit.js'
import { endTicketWorkForTrigger } from './ticket-trigger-teardown.js'
import {
  isOwnPersonalAssistantChannel,
  personalAssistantTriggerAuthorWhere,
  type AgentTriggerHolder,
} from './personal-assistant-triggers.js'
import { visibleTriggerWhere, type TriggerVisibility } from './trigger-visibility.js'
import { changeTriggerVisibility } from './trigger-visibility-change.js'

export type AgentTriggerScope = { organizationId: string; triggerId: string; viewerUserId?: string | null }

/** The team of the PA conversation a Personal Assistant trigger posts into. */
const personalAssistantTriggerTeamId = async (
  prisma: PrismaClient,
  organizationId: string,
  trigger: { targetChannelId: string | null; targetThreadId: string | null },
): Promise<string | null> => {
  const thread = !trigger.targetChannelId && trigger.targetThreadId
    ? await prisma.thread.findUnique({ where: { id: trigger.targetThreadId }, select: { channelId: true } })
    : null
  const channelId = trigger.targetChannelId ?? thread?.channelId ?? null
  return channelId ? resolveChannelOwningTeamId(prisma, { channelId, organizationId }) : null
}

/** Why an open event trigger's config may not name a catalogue event. */
export const OPEN_EVENT_STAYS_OPEN =
  'this trigger listens to open events; create another trigger for a catalogue event'
/** Every trigger is tenant-scoped through its agent (including bound global
 * agents) or its workflow installation; never look up a caller id bare. */
export const agentTriggerScopeWhere = (
  scope: AgentTriggerScope, includeRetiredMailbox = false,
): Prisma.AgentTriggerWhereInput => ({
  id: scope.triggerId,
  crmWatchId: null,
  personalSmsAccessId: null,
  guestBookingAllocationId: null,
  admittedMailboxId: null,
  ...(includeRetiredMailbox ? {} : { retiredAt: null }),
  AND: [
    ...(includeRetiredMailbox ? [{ OR: [{ retiredAt: null },
      { config: { path: ['mailboxRouting', 'accountId'], not: Prisma.AnyNull } }] }] : []),
    ...(scope.viewerUserId === undefined ? [] : [visibleTriggerWhere(scope.viewerUserId)]),
  ],
  OR: [
    {
      agent: {
        OR: [
          { organizationId: scope.organizationId },
          { bindings: { some: { channel: { organizationId: scope.organizationId } } } },
        ],
      },
    },
    { workflowInstallation: { organizationId: scope.organizationId } },
  ],
})

/** An agent's triggers a holder may read (`resolveAgentTriggerHolder`), before any narrowing. */
export const agentTriggerHolderWhere = (
  agentId: string,
  holder: AgentTriggerHolder,
  restrictMailbox = true,
): Prisma.AgentTriggerWhereInput => ({
  deliveries: { none: { source: EXPLICIT_START_DELIVERY } },
  agentId,
  admittedMailboxId: null,
  retiredAt: null,
  crmWatchId: null,
  personalSmsAccessId: null,
  guestBookingAllocationId: null,
  AND: [...(restrictMailbox ? [holder.mailboxRules ?? withoutMailRoutingTriggers] : []),
    holder.authorUserId === null
      ? { OR: [visibleTriggerWhere(holder.viewerUserId ?? null), mailRoutingTriggerWhere] }
      : personalAssistantTriggerAuthorWhere(holder.authorUserId, holder.teamId)],
})

/**
 * An agent's triggers; on the Personal Assistant, only the ones `holder` set up
 * (`resolveAgentTriggerHolder`). `state: 'live'` leaves out the done one-off
 * schedules, which `listDoneAgentTriggers` pages.
 */
export const listAgentTriggers = async (
  prisma: PrismaClient,
  agentId: string,
  holder: AgentTriggerHolder = { authorUserId: null },
  query: AgentTriggerListQuery = {},
): Promise<AgentTriggerRecord[]> =>
  (await prisma.agentTrigger.findMany({
    where: query.state === 'live'
      ? { AND: [agentTriggerHolderWhere(agentId, holder), liveTriggerWhere] }
      : agentTriggerHolderWhere(agentId, holder),
    orderBy: { createdAt: 'asc' },
  })).map((trigger) => mapTriggerRecord(trigger, TRIGGER_ADMIN_AUDIENCE))

/**
 * A page of an agent's done one-off schedules, newest first.
 *
 * They are paged because they only ever accumulate: every reminder an agent
 * was asked for leaves one. The count and the page read the same admitted
 * scope in one snapshot, as the delivery history does.
 */
export const listDoneAgentTriggers = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  agentId: string,
  holder: AgentTriggerHolder,
  query: AgentDoneTriggerListQuery,
): Promise<{ data: AgentTriggerRecord[]; meta: PaginationMeta }> => {
  const where: Prisma.AgentTriggerWhereInput = {
    AND: [
      agentTriggerHolderWhere(agentId, holder),
      doneOneOffScheduleWhere,
      ...(query.threadId ? [{ targetThreadId: query.threadId }] : []),
    ],
  }
  const cursor = decodeKeysetCursor(query.cursor)
  const backward = query.direction === 'backward'
  const boundary: Prisma.AgentTriggerWhereInput = cursor ? { OR: [
    { createdAt: backward ? { gt: cursor.createdAt } : { lt: cursor.createdAt } },
    { createdAt: cursor.createdAt, id: backward ? { gt: cursor.id } : { lt: cursor.id } },
  ] } : {}
  const limit = resolvePageLimit(query.limit)
  const readPage = (tx: Prisma.TransactionClient) => Promise.all([
    tx.agentTrigger.count({ where }),
    tx.agentTrigger.findMany({
      where: { AND: [where, boundary] },
      take: limit + 1,
      orderBy: [{ createdAt: backward ? 'asc' : 'desc' }, { id: backward ? 'asc' : 'desc' }],
    }),
  ])
  const [total, rows] = '$transaction' in prisma
    ? await prisma.$transaction(readPage, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
    : await readPage(prisma)
  const page = buildPage({ rows, total, limit, direction: query.direction, hasCursor: Boolean(cursor) })
  return {
    data: page.data.map((trigger) => mapTriggerRecord(trigger, TRIGGER_ADMIN_AUDIENCE)),
    meta: page.meta,
  }
}

export const getAgentTrigger = async (
  prisma: PrismaClient,
  scope: AgentTriggerScope,
): Promise<AgentTriggerRecord | null> => {
  const trigger = await prisma.agentTrigger.findFirst({
    where: { AND: [agentTriggerScopeWhere(scope, true),
      { deliveries: { none: { source: EXPLICIT_START_DELIVERY } } }] },
  })
  return trigger ? mapTriggerRecord(trigger) : null
}

/**
 * An updated trigger, and what the edit did to the standing machine access a
 * ticket trigger holds, for the door that saved it to say.
 */
export type AgentTriggerUpdateResult = AgentTriggerRecord & { machineAccess?: StandingPolicyTriggerEditEffect }

/**
 * Who is saving: the actor, for the machine-access transitions an edit can
 * cause, and the editor, for the checks that ask what that person may read (a
 * document trigger's space).
 */
export type AgentTriggerWriteOptions = { actor?: StandingPolicyActor; editor?: AgentTriggerEditor;
  actorContext?: AuthorizedActionContext
  /** The editor's live session, for a save that changes whose the trigger is (`changeTriggerVisibility`). */
  launchOrigin?: ScheduledTriggerLaunchOrigin }

type AgentTriggerUpdateInput = {
  webhookSigningSecret?: string
  config?: Record<string, unknown>
  description?: string | null
  enabled?: boolean
  name?: string | null
  nextRunAt?: string | null
  status?: AgentTriggerStatus
  targetChannelId?: string | null
  targetThreadId?: string | null
  visibility?: TriggerVisibility
}

/**
 * A `ticket_changed` edit. A config patch names only the keys it changes: the
 * stored config is read back in the input's words (`ticketChangedConfigAsInput`),
 * the patch laid over it one level deep (`mergeTicketConfigPatch`, so
 * `{follow: {kinds}}` keeps `includeSourceEvents`), and the whole is resolved
 * and checked again, exactly as
 * a create is — including when the edit only switches the trigger on, which is
 * when the one-pickup-per-column rule can newly bite. A refusal throws
 * `TriggerConfigRefusalError`; a name or description edit resolves nothing.
 */
const updateTicketChangedTrigger = async (
  prisma: PrismaClient,
  existing: { agentId: string | null; config: unknown; enabled: boolean; id: string; targetChannelId: string | null },
  input: AgentTriggerUpdateInput,
  options: AgentTriggerWriteOptions,
): Promise<AgentTriggerUpdateResult | null> => {
  const actor = options.actor ?? { userId: null }
  let machineAccess: StandingPolicyTriggerEditEffect | null = null
  const agentId = existing.agentId
  if (!agentId) return null
  const status = input.status ?? (input.enabled === undefined ? undefined : input.enabled ? 'active' : 'paused')
  const enabled = status === 'paused' ? false : input.enabled
  const reresolve = enabled === true || input.config !== undefined || input.nextRunAt !== undefined
    || input.targetChannelId !== undefined || input.targetThreadId !== undefined
  const configRecord = isJsonRecord(existing.config) ? existing.config : {}
  if (configRecord.boardResearch && (options.actorContext?.actor.actorType !== 'user'
    || options.actorContext.actionContext.agentCredentialId || options.actorContext.actionContext.agentId)) {
    throw new BoardResearchAuthorityError('missing')
  }
  const original = HumanAuthorizationOriginSchema.safeParse(configRecord.authorizerOrigin)
  const prepared = original.success ? await preparePrivateTicketOwnerGrantFromActor(options.actorContext,
    { origin: original.data, ownerUserId: original.data.userId, triggerId: existing.id }) : null
  const trigger = await prisma.$transaction(async (tx) => {
    await lockBoardResearchAgent(tx, agentId)
    const current = await tx.agentTrigger.findFirst({
      where: { id: existing.id, retiredAt: null }, select: { enabled: true, status: true },
    })
    if (!current) return null
    const agent = await tx.agent.findUnique({
      where: { id: agentId },
      select: { id: true, name: true, organizationId: true },
    })
    if (!agent?.organizationId) return null
    let resolvedData: Prisma.AgentTriggerUncheckedUpdateInput = {}
    if (reresolve) {
      const resolved = await resolveTicketChangedTrigger(tx, {
        agent: { id: agent.id, name: agent.name, organizationId: agent.organizationId },
        config: mergeTicketConfigPatch(
          ticketChangedConfigAsInput(existing.config),
          stripServerOwnedTriggerConfig(input.config),
        ),
        enabled: enabled ?? existing.enabled,
        excludeTriggerId: existing.id,
        ownerGrant: prepared?.grant,
        nextRunAt: input.nextRunAt,
        targetChannelId: input.targetChannelId === undefined ? existing.targetChannelId : input.targetChannelId,
        targetThreadId: input.targetThreadId,
      })
      const target = await resolveExecutionTarget(tx, agent.id, { targetChannelId: resolved.targetChannelId })
      if (!target) return null
      resolvedData = {
        config: mergeTriggerConfigPreservingIdentity(existing.config, resolved.config) as Prisma.InputJsonValue,
        scopeBoardId: resolved.scopeBoardId,
        scopeProjectId: resolved.scopeProjectId,
        targetChannelId: target.channelId,
        // One thread per ticket, never the channel's General thread (`createTicketChangedTrigger`).
        targetThreadId: null,
      }
      const previous = BoardResearchAuthorizationSchema.safeParse(configRecord.boardResearchAuthorization)
      const nextPolicy = resolved.config.boardResearch
      const unchanged = previous.success && JSON.stringify(previous.data.policy) === JSON.stringify(nextPolicy)
        && previous.data.boardId === resolved.scopeBoardId && previous.data.projectId === resolved.scopeProjectId
        && previous.data.ruleDigest === boardResearchRuleDigest(resolved.config,
          target.channelId)
      if (nextPolicy && !unchanged) {
        const authorization = await captureBoardResearchAuthorization(tx, {
          actor: options.actorContext, organizationId: agent.organizationId, projectId: resolved.scopeProjectId,
          boardId: resolved.scopeBoardId, researcherAgentId: agent.id, policy: nextPolicy,
          ruleConfig: resolved.config, targetChannelId: target.channelId,
        })
        resolvedData.config = { ...(resolvedData.config as Prisma.InputJsonObject),
          boardResearchAuthorization: authorization as unknown as Prisma.InputJsonValue }
      } else if (!nextPolicy && configRecord.boardResearchAuthorization) {
        const config = { ...(resolvedData.config as Prisma.InputJsonObject) }
        delete config.boardResearchAuthorization
        resolvedData.config = config
      }
    }
    const updated = await tx.agentTrigger.update({
      where: { id: existing.id },
      data: { description: input.description, enabled, name: input.name, status, ...resolvedData,
        ...(enabled === true && (!current.enabled || current.status !== 'active') ? { ticketEventsAfter: new Date() } : {}),
      },
    })
    // Switching it off ends the work it holds and its machine access, in this
    // same write; an edit of a pinned field suspends that access.
    if (enabled === false) {
      await endTicketWorkForTrigger(tx, { actor, reason: 'trigger_disabled', triggerId: existing.id })
    } else if (reresolve) {
      machineAccess = await applyTriggerEditToStandingPolicyInTransaction(tx, { actor, trigger: updated })
    }
    const saved = isJsonRecord(updated.config) ? updated.config : {}
    if (saved.boardResearch && updated.enabled && updated.status === 'active') {
      await enqueueBoardResearchDispatch(tx, { organizationId: agent.organizationId,
        triggerId: updated.id, causeId: updated.updatedAt.toISOString() })
    }
    return updated
  })
  return trigger
    ? { ...mapTriggerRecord(trigger, TRIGGER_ADMIN_AUDIENCE), ...(machineAccess ? { machineAccess } : {}) }
    : null
}

/** Who is editing, for the checks that ask what that person may read. */
export type AgentTriggerEditor = { userId: string; uoaIdentity?: UoaSessionIdentity }

/**
 * A `document_changed` edit: the patch over the stored config
 * (`mergeDocumentConfigPatch`), resolved and checked again as a create is —
 * the editor, when a person, must be able to read the space it now watches.
 * Switching it back on resolves it too, so a space that went private, or an
 * agent that lost its channel, is refused rather than re-armed.
 */
const updateDocumentChangedTrigger = async (
  prisma: PrismaClient,
  existing: { agentId: string | null; config: unknown; id: string; targetChannelId: string | null },
  input: AgentTriggerUpdateInput,
  editor: AgentTriggerEditor | null,
): Promise<AgentTriggerRecord | null> => {
  const agentId = existing.agentId
  if (!agentId) return null
  const status = input.status ?? (input.enabled === undefined ? undefined : input.enabled ? 'active' : 'paused')
  const enabled = status === 'paused' ? false : input.enabled
  const reresolve = enabled === true || input.config !== undefined || input.nextRunAt !== undefined
    || input.targetChannelId !== undefined || input.targetThreadId !== undefined
  const agent = await prisma.agent.findUnique({
    where: { id: agentId },
    select: { id: true, name: true, organizationId: true },
  })
  if (!agent?.organizationId) return null
  let resolvedData: Prisma.AgentTriggerUncheckedUpdateInput = {}
  if (reresolve) {
    // A change to what it watches, or switching it back on, is a person's —
    // asked whether they can read it — never a token's or an agent's alone.
    if (!editor) {
      throw new TriggerConfigRefusalError([{ path: 'config', reason: DOCUMENT_TRIGGER_NEEDS_A_PERSON }])
    }
    const resolved = await resolveDocumentChangedTrigger(prisma, {
      agent: { id: agent.id, name: agent.name, organizationId: agent.organizationId },
      author: editor,
      config: mergeDocumentConfigPatch(
        documentChangedConfigAsInput(existing.config),
        stripServerOwnedTriggerConfig(input.config),
      ),
      nextRunAt: input.nextRunAt,
      targetChannelId: input.targetChannelId === undefined ? existing.targetChannelId : input.targetChannelId,
      targetThreadId: input.targetThreadId,
    })
    const target = await resolveExecutionTarget(prisma, agent.id, { targetChannelId: resolved.targetChannelId })
    if (!target) return null
    resolvedData = {
      config: mergeTriggerConfigPreservingIdentity(existing.config, resolved.config) as Prisma.InputJsonValue,
      scopeProjectId: resolved.scopeProjectId,
      scopeBoardId: null,
      targetChannelId: target.channelId,
      targetThreadId: null,
    }
  }
  const updated = await prisma.agentTrigger.update({
    where: { id: existing.id },
    data: { description: input.description, enabled, name: input.name, status, ...resolvedData },
  })
  return mapTriggerRecord(updated, TRIGGER_ADMIN_AUDIENCE)
}

export const updateAgentTrigger = async (
  prisma: PrismaClient,
  scope: AgentTriggerScope,
  input: AgentTriggerUpdateInput,
  options: AgentTriggerWriteOptions = {},
): Promise<AgentTriggerUpdateResult | null> => {
  const targetChanged = input.targetChannelId !== undefined || input.targetThreadId !== undefined
  const editableWhere: Prisma.AgentTriggerWhereInput = {
    ...agentTriggerScopeWhere({ organizationId: scope.organizationId, triggerId: scope.triggerId }),
    deliveries: { none: { source: EXPLICIT_START_DELIVERY } },
  }
  const visibilityWhere = scope.viewerUserId === undefined ? [] : [targetChanged && options.actorContext
    ? { OR: [visibleTriggerWhere(scope.viewerUserId), mailRoutingTriggerWhere] }
    : visibleTriggerWhere(scope.viewerUserId)]
  const existing = await prisma.agentTrigger.findFirst({
    where: { AND: [editableWhere, ...visibilityWhere] },
    select: {
      agent: { select: { agentKind: true, visibility: true } },
      agentId: true, config: true, enabled: true, eventName: true, id: true,
      managedSourceKey: true, scopeRef: true, targetChannelId: true,
      targetThreadId: true, type: true, signingSecret: true, status: true,
    },
  })
  if (!existing) return null
  if (existing.managedSourceKey) {
    throw new TriggerConfigRefusalError([{ path: 'config',
      reason: 'Change this trigger through the mailbox or Clients channel that owns it.' }])
  }
  if (existing.type === 'webhook' && isJsonRecord(existing.config) && existing.config.sentry
    && (existing.status === 'needs_reauthorization' && (input.enabled !== undefined || input.status !== undefined)
      || existing.status === 'error' && (input.enabled === true || input.status === 'active'))) {
    throw new TriggerConfigRefusalError([{ path: 'enabled',
      reason: 'Use Reauthorize or Resume to repair this Sentry trigger before enabling it.' }])
  }
  // Whose it is, changed over before anything else reads its identity; null when the save leaves that alone.
  const reidentified = await changeTriggerVisibility(prisma, { existing, requested: input.visibility,
    actorContext: options.actorContext, origin: options.launchOrigin })
  if (existing.type === 'ticket_changed') return updateTicketChangedTrigger(prisma, existing, input, options)
  if (existing.type === 'document_changed') {
    return updateDocumentChangedTrigger(prisma, existing, input, options.editor ?? null)
  }
  // A catalogue event's trigger resolves again (docs/standards/internal-events.md);
  // an open one never becomes one — that is another trigger.
  if (existing.eventName) return updateInternalEventTrigger(prisma, existing, input, options.editor ?? null)
  if (existing.type === 'event' && input.config !== undefined && isInternalEventTriggerConfig(input.config)) {
    throw new TriggerConfigRefusalError([{ path: 'event', reason: OPEN_EVENT_STAYS_OPEN }])
  }
  const agentId = existing.agentId
  const sharedMailDestination = targetChanged && existing.agent?.agentKind !== 'personal_assistant'
    && isJsonRecord(existing.config) && isJsonRecord(existing.config['mailboxRouting'])
  const destination = { targetChannelId: input.targetChannelId === undefined
    ? existing.targetChannelId : input.targetChannelId,
  targetThreadId: input.targetThreadId === undefined
    ? input.targetChannelId && input.targetChannelId !== existing.targetChannelId
      ? undefined : existing.targetThreadId : input.targetThreadId }
  const target = sharedMailDestination ? { channelId: existing.targetChannelId, threadId: existing.targetThreadId }
    : agentId
    ? targetChanged
      ? await resolveExecutionTarget(prisma, agentId, destination)
      : { channelId: existing.targetChannelId, threadId: existing.targetThreadId }
    : targetChanged ? null : { channelId: null, threadId: null }
  if (!target || (agentId && (!target.channelId || !target.threadId))) return null
  const identified = reidentified ?? existing.config
  const author = extractTriggerEffectiveUserId(identified)
  // A Personal Assistant trigger stays in its author's own PA conversation, in
  // the team of the conversation it already posts into.
  if (targetChanged && existing.agent?.agentKind === 'personal_assistant' && !(author && target.channelId
    && await isOwnPersonalAssistantChannel(prisma, {
      channelId: target.channelId, organizationId: scope.organizationId, userId: author,
      teamId: await personalAssistantTriggerTeamId(prisma, scope.organizationId, existing) ?? '',
    }))) return null
  const status = input.status ?? (input.enabled === undefined ? undefined : input.enabled ? 'active' : 'paused')
  const config = input.config === undefined
    ? identified
    : mergeTriggerConfigPreservingIdentity(identified, input.config)
  const privatizingWebhook = existing.type === 'webhook' && reidentified !== null && input.visibility === 'private'
  if (privatizingWebhook && existing.signingSecret
    && (!input.webhookSigningSecret || input.webhookSigningSecret === existing.signingSecret)) {
    throw new TriggerConfigRefusalError([{ path: 'webhookSigningSecret',
      reason: 'To make this signed webhook private, supply a new signing secret for its sender.' }])
  }
  const normalizedConfig = existing.type === 'webhook'
    ? ensureWebhookConfig(privatizingWebhook && isJsonRecord(config) ? { ...config, apiKey: undefined } : config)
    : config
  if (existing.type === 'webhook' && Boolean(isJsonRecord(existing.config) && existing.config.sentry)
    !== Boolean(isJsonRecord(normalizedConfig) && normalizedConfig.sentry)) {
    throw new TriggerConfigRefusalError([{ path: 'sentry', reason: 'Create another trigger to change its webhook source.' }])
  }
  if (existing.type === 'webhook' && (input.config !== undefined || input.enabled === true
    || input.status === 'active' || input.webhookSigningSecret !== undefined)) {
    await validateSentryWebhookSettings(prisma, { config: normalizedConfig as Record<string, unknown>,
      actorContext: options.actorContext, signingSecret: input.webhookSigningSecret ?? existing.signingSecret })
  }
  if (existing.type === 'scheduled' && input.config !== undefined && !parseScheduledCronConfig(normalizedConfig)) return null
  if (existing.type === 'interval' && input.config !== undefined && !parseIntervalMinutes(normalizedConfig)) return null
  const shouldPersistConfig = reidentified !== null || (existing.type === 'webhook' ? input.config !== undefined || !extractWebhookApiKey(existing.config) : input.config !== undefined)
  const timingKeys = existing.type === 'interval' ? ['interval_minutes', 'until'] : ['cron', 'timezone', 'until']
  const previousConfig = isJsonRecord(existing.config) ? existing.config : {}
  const configRecord = isJsonRecord(normalizedConfig) ? normalizedConfig : {}
  const recompute = input.nextRunAt === undefined && input.config !== undefined
    && timingKeys.some(key => previousConfig[key] !== configRecord[key])
  const nextRunAt = existing.type === 'scheduled' || existing.type === 'interval' ? input.nextRunAt === undefined ? recompute ? normalizeNextRunAt({ config: isJsonRecord(normalizedConfig) ? normalizedConfig : undefined, type: existing.type }) : undefined : input.nextRunAt === null ? null : normalizeNextRunAt({ config: isJsonRecord(normalizedConfig) ? normalizedConfig : undefined, nextRunAt: input.nextRunAt, type: existing.type }) : input.nextRunAt === undefined ? undefined : input.nextRunAt === null ? null : new Date(input.nextRunAt)
  // A schedule's carried person approves its work again only by changing it themself; anyone else's
  // change to its instructions or destination leaves the old approval, which then no longer holds.
  const work = { config: normalizedConfig, targetChannelId: target.channelId, targetThreadId: target.threadId }
  const restamped = (existing.type === 'scheduled' || existing.type === 'interval')
    && approvesAsCarriedPerson(options.actorContext, author) && carriedWorkChanged({ config: existing.config,
      targetChannelId: existing.targetChannelId, targetThreadId: existing.targetThreadId }, work)
    ? stampCarriedAuthority(configRecord, author, work) : null
  const configToWrite = restamped ?? (shouldPersistConfig ? normalizedConfig : undefined)
  const write = async (tx: PrismaClient | Prisma.TransactionClient, destination = target) => {
    try {
      return await tx.agentTrigger.update({
        where: {
          id: existing.id,
          managedSourceKey: null,
          ...(privatizingWebhook ? { signingSecret: existing.signingSecret } : {}),
          AND: [
            editableWhere,
            // Mailbox destination edits already recheck the live grant under both row locks.
            ...(sharedMailDestination ? [mailRoutingTriggerWhere] : scope.viewerUserId === undefined
              ? [] : [visibleTriggerWhere(scope.viewerUserId)]),
            // A stale edit cannot restore a previous owner's launch authority.
            ...(configToWrite === undefined && !sharedMailDestination ? [] : [{ config: { equals: existing.config === null
              ? Prisma.JsonNull : existing.config as Prisma.InputJsonValue } }]),
          ],
        },
        data: { signingSecret: input.webhookSigningSecret, name: input.name, description: input.description,
          enabled: status === 'paused' ? false : input.enabled, status,
          config: configToWrite as Prisma.InputJsonValue | undefined,
          ...(targetChanged ? { targetChannelId: destination.channelId, targetThreadId: destination.threadId } : {}),
          nextRunAt },
      })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError
        && error.code === 'P2025') return null
      throw error
    }
  }
  if (sharedMailDestination && agentId) {
    const updated = await withMailRoutingDestination(prisma, { triggerId: existing.id, agentId,
      organizationId: scope.organizationId, config: existing.config, actorContext: options.actorContext,
      destination }, async (tx, destination) => write(tx, destination))
    return updated ? mapTriggerRecord(updated, TRIGGER_ADMIN_AUDIENCE) : null
  }
  const trigger = Object.hasOwn(configRecord, 'todoTemplateId') && (input.config !== undefined || input.enabled === true)
    ? agentId
      ? await prisma.$transaction(async (tx) => {
          await acquireAgentTodoAgentLock(tx, agentId)
          return await validateTodoTemplateTriggerConfig(tx, agentId, configRecord)
            ? write(tx) : null
        })
      : null
    : await write(prisma)
  return trigger ? mapTriggerRecord(trigger, TRIGGER_ADMIN_AUDIENCE) : null
}

export const deleteAgentTrigger = async (
  prisma: PrismaClient,
  scope: AgentTriggerScope,
  options: AgentTriggerWriteOptions = {},
): Promise<boolean> => {
  return prisma.$transaction(async (tx) => {
    const trigger = await tx.agentTrigger.findFirst({
      where: agentTriggerScopeWhere(scope),
      select: { id: true, type: true, agentId: true, managedSourceKey: true, config: true },
    })
    if (!trigger || trigger.managedSourceKey) return false
    if (isJsonRecord(trigger.config) && isJsonRecord(trigger.config.mailboxRouting)) {
      const retired = await tx.agentTrigger.updateMany({ where: agentTriggerScopeWhere(scope),
        data: { retiredAt: new Date(), enabled: false, status: 'paused' } })
      if (!retired.count) return false
      await tx.agentTriggerDelivery.updateMany({ where: { triggerId: trigger.id }, data: { nextRetryAt: null } })
      return true
    }
    if (trigger.type === 'ticket_changed' && trigger.agentId) {
      await lockBoardResearchAgent(tx, trigger.agentId)
      const retired = await tx.agentTrigger.updateMany({
        where: agentTriggerScopeWhere(scope),
        data: { retiredAt: new Date(), enabled: false, status: 'paused' },
      })
      if (!retired.count) return false
      await endTicketWorkForTrigger(tx, { actor: options.actor, reason: 'trigger_deleted', triggerId: trigger.id })
      await tx.agentTriggerDelivery.updateMany({ where: { triggerId: trigger.id }, data: { nextRetryAt: null } })
      return true
    }
    if (await tx.agentTriggerDelivery.count({ where: { triggerId: trigger.id } })) return false
    await endTicketWorkForTrigger(tx, { actor: options.actor, reason: 'trigger_deleted', triggerId: trigger.id })
    return (await tx.agentTrigger.deleteMany({ where: agentTriggerScopeWhere(scope) })).count > 0
  })
}
