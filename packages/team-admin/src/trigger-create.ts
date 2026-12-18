import { verifyTriggerLaunchOrigin } from './trigger-origin-authority.js'
import { validateSentryWebhookSettings } from './sentry-webhook-settings.js'
import { captureBoardResearchAuthorization } from './board-research-authority.js'
import { enqueueBoardResearchDispatch } from './board-research-dispatch-job.js'
import { preparePrivateTicketOwnerGrantFromActor, type PrivateTicketOwnerGrant } from '@nessie/runtime'
import { agentTodoScopeWhere, hasPersonalAgentTodoScope } from './agent-todo-scope.js'
import { documentTriggerCreationTime } from '@nessie/knowledge'
import { Prisma, type PrismaClient } from '@prisma/client'
import {
  isInternalEventTriggerConfig, isUntrustedInput, UntrustedInputSettingsSchema,
  ScheduledTriggerLaunchOriginSchema,
  type ArrivalWatch,
  type AuthorizedActionContext,
  type AgentTriggerRecord,
  type AgentTriggerType,
  type ScheduledTriggerLaunchOrigin,
  type RepositorySource,
  type UoaSessionIdentity,
} from '@nessie/schemas'

import {
  ensureWebhookConfig,
  mapTriggerRecord,
  normalizeNextRunAt,
  resolveExecutionTarget,
  SCHEDULER_TRIGGER_TYPES,
  TRIGGER_ADMIN_AUDIENCE,
} from './trigger-core.js'
import { stripServerOwnedTriggerConfig } from './trigger-config-identity.js'
import { approvesAsCarriedPerson, stampCarriedAuthority } from './trigger-carried-authority.js'
import { TriggerConfigRefusalError } from './trigger-config-refusal.js'
import { DOCUMENT_TRIGGER_NEEDS_A_PERSON, resolveDocumentChangedTrigger } from './trigger-document-config.js'
import { createInternalEventTrigger } from './trigger-internal-event-write.js'
import { resolveTicketChangedTrigger } from './trigger-ticket-config.js'
import { unreleasedTriggerTypeRefusal } from './trigger-type-availability.js'
import { acquireAgentTodoAgentLock } from './agent-todo-lock.js'
import { isOwnPersonalAssistantChannel, personalAssistantTriggerTypeRefusal } from './personal-assistant-triggers.js'
import { resolveTriggerVisibility, type TriggerVisibility } from './trigger-visibility.js'
import {
  defaultTriggerConversation, placeTriggerConversation, refuseHereWithoutThread, type TriggerConversationChoice,
} from './agent-source-conversation.js'
import { inTransaction } from './agent-source-transaction.js'

/**
 * The config JSON is otherwise open-ended. This named check is the one place
 * a `todoTemplateId` becomes a scheduled capability rather than inert data.
 */
export const validateTodoTemplateTriggerConfig = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  agentId: string,
  config: Record<string, unknown>,
): Promise<boolean> => {
  const todoTemplateId = config['todoTemplateId']
  if (todoTemplateId === undefined) return true
  if (typeof todoTemplateId !== 'string') return false
  const agent = await prisma.agent.findUnique({
    select: { organizationId: true, todosEnabled: true, agentKind: true, systemSlug: true, teamId: true },
    where: { id: agentId },
  })
  if (!agent?.todosEnabled || !agent.organizationId) return false
  // Config identity was normalized by the write boundary, never by the model.
  const origin = ScheduledTriggerLaunchOriginSchema.safeParse(config['launchOrigin'])
  const principalUserId = hasPersonalAgentTodoScope(agent)
    ? origin.success ? origin.data.userId : null : null
  if (hasPersonalAgentTodoScope(agent) && !principalUserId) return false
  // The template is the trigger's team's: the team it was set up in, else the agent's.
  const teamId = origin.success ? origin.data.teamId : agent.teamId
  if (!teamId) return false
  return Boolean(await prisma.agentTodoTemplate.findFirst({
    select: { id: true },
    where: {
      agentId,
      id: todoTemplateId,
      ...agentTodoScopeWhere({ principalUserId, teamId }),
      organizationId: agent.organizationId,
      status: 'active',
    },
  }))
}

/** Why a catalogue event is refused on the Personal Assistant. */
export const PERSONAL_ASSISTANT_INTERNAL_EVENT_REFUSAL =
  'the Personal Assistant\'s triggers act for its person; an internal event wakes an ordinary agent as itself'

type CreateAgentTriggerInput = {
  webhookSigningSecret?: string
  /** Where a standing trigger reports in an agent DM (`placeTriggerConversation`). */
  conversation?: TriggerConversationChoice
  config?: Record<string, unknown>
  description?: string
  enabled?: boolean
  name?: string
  nextRunAt?: string
  targetChannelId?: string
  targetThreadId?: string
  type: AgentTriggerType
  /** Private or team-wide, where the person chooses (`resolveTriggerVisibility`). */
  visibility?: TriggerVisibility
}

/**
 * Create a trigger on an agent. Shared by `POST /api/v1/workflows/agents/:agentId/triggers`
 * and the personal assistant's `agent_trigger_create` tool: `launchOrigin` is a
 * trusted, caller-supplied argument in both, because only the surface holding a
 * live session can say which user and UOA team a future fire inherits.
 *
 * `authorUserId` is who set the trigger up, recorded for every type. It is
 * authorship only and grants nothing: no fire path reads it as the identity a
 * run acts as (docs/standards/ticket-work.md). The identity a fire acts as is
 * `launchOrigin`, stamped as `createdByUserId` with it: on every private
 * trigger, whatever wakes it, and on Sentry webhook triage. A team-wide
 * trigger gets the same capture as its `authorizerOrigin` instead: who armed
 * it and pays for it, never who its runs act as
 * (docs/standards/trigger-visibility.md).
 *
 * A `ticket_changed` or `document_changed` config is resolved and checked
 * field by field (`resolveTicketChangedTrigger`, `resolveDocumentChangedTrigger`),
 * and a refusal throws `TriggerConfigRefusalError` naming each field. Every
 * other type answers null for anything it refuses, as it always has.
 */
export const createAgentTrigger = async (
  prisma: PrismaClient,
  agentId: string,
  input: CreateAgentTriggerInput,
  trusted: {
    actorContext?: AuthorizedActionContext
    authorUserId?: string
    /** The author's live UOA identity, for the checks that ask what the author may read. */
    authorUoaIdentity?: UoaSessionIdentity
    launchOrigin?: ScheduledTriggerLaunchOrigin
    privateVisibilityRefusal?: string
    repository?: { source: RepositorySource; key: string }
    /** A mailbox rule's routing, server-owned, so the row is a mailbox rule from its first write. */
    mailboxRouting?: { accountId: string; source: 'mailbox' | 'provider'; teamId: string }
    /** An arrival watch, server-owned, so the row is a watch from its first write and is placed as one. */
    arrivalWatch?: ArrivalWatch
  } = {},
): Promise<AgentTriggerRecord | null> => {
  // The surfaces refuse an unreleased type with its own sentence first; this
  // is the floor under them, before anything is read or written.
  if (unreleasedTriggerTypeRefusal(input.type)) return null
  refuseHereWithoutThread(input)
  const agent = await prisma.agent.findUnique({
    where: { id: agentId },
    select: {
      id: true,
      agentKind: true,
      name: true,
      organizationId: true,
      systemSlug: true,
      visibility: true,
    },
  })

  // v1 global agents own no automation. A scheduled run reconstructs its
  // creator's identity, which is exactly the identity a DM-homed global agent
  // delegates from — so an unattended fire would wield an absent person's
  // authority. Every blueprint declares `allowsSelfTriggers: false`; this is
  // that declaration enforced where triggers are actually written.
  if (!agent || agent.systemSlug) {
    return null
  }
  // The Personal Assistant's triggers are its author's own
  // (`personal-assistant-triggers.ts`): a type that needs no project channel,
  // a launch identity on every type rather than only on a schedule, and its
  // author's own PA conversation as the only target (checked in `create`).
  const isPersonalAssistant = agent.agentKind === 'personal_assistant'
  if (isPersonalAssistant && personalAssistantTriggerTypeRefusal(input.type)) {
    return null
  }
  if (input.type === 'webhook' && (input.config?.repository || input.config?.repositorySource)) {
    throw new TriggerConfigRefusalError([{ path: 'repository', reason: 'Connect the repository in a live project conversation.' }])
  }
  const clientConfig = stripServerOwnedTriggerConfig(input.config)
  if (isUntrustedInput(clientConfig)) {
    const actor = trusted.actorContext?.actor
    if (input.type !== 'webhook' || input.visibility !== 'private' || trusted.repository
      || trusted.actorContext?.actionContext.agentCredentialId || trusted.actorContext?.actionContext.agentId
      || actor?.actorType !== 'user' || actor.actorId !== trusted.launchOrigin?.userId
      || input.nextRunAt !== undefined
      || Object.keys(clientConfig).some(key => key !== 'untrustedInput')
      || !UntrustedInputSettingsSchema.safeParse(clientConfig.untrustedInput).success) {
      throw new TriggerConfigRefusalError([{ path: 'untrustedInput',
        reason: 'Create a private webhook with valid categories and optional CRM fields.' }])
    }
  }
  const isScheduled = SCHEDULER_TRIGGER_TYPES.includes(input.type)
  // Whose the trigger is decides whose identity its fires carry: a private
  // one its owner's, on every type; a team-wide one nobody's.
  const visibility = resolveTriggerVisibility({
    agent, config: clientConfig, requested: input.visibility, type: input.type,
  })
  if (visibility === 'private' && trusted.privateVisibilityRefusal) {
    throw new TriggerConfigRefusalError([{ path: 'visibility', reason: trusted.privateVisibilityRefusal }])
  }
  const carriesLaunchOrigin = visibility === 'private'
    || input.type === 'webhook' && Object.hasOwn(clientConfig, 'sentry')
  const parsedLaunchOrigin = carriesLaunchOrigin
    ? ScheduledTriggerLaunchOriginSchema.safeParse(trusted.launchOrigin)
    : null
  if (parsedLaunchOrigin && !parsedLaunchOrigin.success) {
    return null
  }
  const launchOrigin = parsedLaunchOrigin?.success
    ? parsedLaunchOrigin.data
    : undefined
  const authorization = !carriesLaunchOrigin && trusted.launchOrigin
    ? ScheduledTriggerLaunchOriginSchema.safeParse(trusted.launchOrigin) : null
  if (authorization && !authorization.success) return null
  const authorizerOrigin = authorization?.success ? authorization.data : undefined
  const organization = agent.organizationId ? await prisma.organization.findUnique({
    where: { id: agent.organizationId }, select: { externalOrgId: true },
  }) : null
  if (organization?.externalOrgId && !launchOrigin && !authorizerOrigin) return null

  const authorUserId = launchOrigin?.userId ?? authorizerOrigin?.userId ?? trusted.authorUserId
  const authorship = authorUserId ? { authorUserId } : {}
  const launchIdentity = launchOrigin ? { createdByUserId: launchOrigin.userId, launchOrigin }
    : authorizerOrigin ? { authorizerOrigin } : {}
  // A mailbox rule is its author's whatever its visibility: the routing and the
  // launch identity are written together, never patched on afterwards.
  if (trusted.mailboxRouting && !trusted.launchOrigin) return null
  const mailboxRule = trusted.mailboxRouting && trusted.launchOrigin
    ? { createdByUserId: trusted.launchOrigin.userId, launchOrigin: trusted.launchOrigin,
      mailboxRouting: trusted.mailboxRouting }
    : {}
  const normalizedConfig = input.type === 'webhook'
    ? { ...ensureWebhookConfig(clientConfig), ...authorship, ...launchIdentity }
    : { ...clientConfig, ...authorship, ...launchIdentity, ...mailboxRule,
      ...(trusted.arrivalWatch && input.type === 'event' ? { watch: trusted.arrivalWatch } : {}) }

  if (input.type === 'webhook') await validateSentryWebhookSettings(prisma, {
    config: normalizedConfig, actorContext: trusted.actorContext, signingSecret: input.webhookSigningSecret,
  })

  const normalizedNextRunAt = normalizeNextRunAt({
    config: normalizedConfig,
    nextRunAt: input.nextRunAt,
    type: input.type,
  })
  if (SCHEDULER_TRIGGER_TYPES.includes(input.type) && !normalizedNextRunAt) {
    return null
  }

  // A catalogue event (docs/standards/internal-events.md): resolved and
  // written in one transaction, like a ticket trigger. It wakes the agent as
  // itself, never as a person, so the Personal Assistant — whose every trigger
  // acts for its person — holds none.
  if (input.type === 'event' && isInternalEventTriggerConfig(clientConfig)) {
    if (!agent.organizationId) return null
    if (isPersonalAssistant) {
      throw new TriggerConfigRefusalError([{ path: 'event', reason: PERSONAL_ASSISTANT_INTERNAL_EVENT_REFUSAL }])
    }
    return createInternalEventTrigger(prisma, {
      agent: { id: agent.id, name: agent.name, organizationId: agent.organizationId },
      author: authorUserId
        ? { userId: authorUserId, ...(trusted.authorUoaIdentity ? { uoaIdentity: trusted.authorUoaIdentity } : {}) }
        : null,
      authorship: { ...authorship, ...launchIdentity },
      clientConfig,
      input,
    })
  }
  if (input.type === 'ticket_changed') {
    if (!agent.organizationId) return null
    return createTicketChangedTrigger(prisma, {
      agent: { id: agent.id, name: agent.name, organizationId: agent.organizationId },
      authorship: { ...authorship, ...launchIdentity },
      clientConfig,
      input,
      launchOrigin: authorizerOrigin,
      actorContext: trusted.actorContext,
      ownerGrant: (await preparePrivateTicketOwnerGrantFromActor(trusted.actorContext,
        { origin: authorizerOrigin, ownerUserId: authorUserId ?? '' })).grant,
    })
  }
  if (input.type === 'document_changed') {
    if (!agent.organizationId) return null
    return createDocumentChangedTrigger(prisma, {
      agent: { id: agent.id, name: agent.name, organizationId: agent.organizationId },
      author: authorUserId
        ? { userId: authorUserId, ...(trusted.authorUoaIdentity ? { uoaIdentity: trusted.authorUoaIdentity } : {}) }
        : null,
      authorship: { ...authorship, ...launchIdentity },
      clientConfig,
      input,
    })
  }
  if (carriesLaunchOrigin) {
    if (!launchOrigin) {
      return null
    }
    if (agent.organizationId !== launchOrigin.organizationId) {
      return null
    }
    if (!await verifyTriggerLaunchOrigin(prisma, launchOrigin, trusted.actorContext)) return null

  }

  const create = async (tx: Prisma.TransactionClient) => {
    if (launchOrigin && !await verifyTriggerLaunchOrigin(tx, launchOrigin, trusted.actorContext)) return null
    if (!await validateTodoTemplateTriggerConfig(tx, agentId, normalizedConfig)) {
      return null
    }
    const target = await resolveExecutionTarget(tx, agentId, {
      targetChannelId: input.targetChannelId,
      targetThreadId: input.targetThreadId,
    })
    if (!target) return null
    if (isPersonalAssistant && !(launchOrigin && await isOwnPersonalAssistantChannel(tx, {
      channelId: target.channelId,
      organizationId: launchOrigin.organizationId,
      teamId: launchOrigin.teamId,
      userId: launchOrigin.userId,
    }))) return null
    // A schedule its creator sets up themself carries them over exactly this work (`trigger-carried-authority.ts`).
    const config = isScheduled && launchOrigin && approvesAsCarriedPerson(trusted.actorContext, launchOrigin.userId)
      ? stampCarriedAuthority(normalizedConfig, launchOrigin.userId,
        { targetChannelId: target.channelId, targetThreadId: target.threadId })
      : normalizedConfig
    const trigger = await tx.agentTrigger.create({
      data: {
        agentId,
        type: input.type,
        enabled: input.enabled ?? true,
        status: input.enabled === false ? 'paused' : 'active',
        name: input.name,
        description: input.description,
        ...(trusted.repository ? { managedSourceKey: trusted.repository.key,
          scopeProjectId: trusted.repository.source.projectId } : {}),
        config: (trusted.repository
          ? { ...config, repositorySource: trusted.repository.source } : config) as Prisma.InputJsonValue,
        signingSecret: input.webhookSigningSecret,
        nextRunAt: normalizedNextRunAt ?? undefined,
        targetChannelId: target.channelId,
        targetThreadId: target.threadId,
      },
      select: { id: true },
    })
    // Its conversation is opened in the transaction that writes it (D1).
    await placeTriggerConversation(tx, {
      triggerId: trigger.id, conversation: input.conversation ?? defaultTriggerConversation(input),
    })
    return mapTriggerRecord(await tx.agentTrigger.findUniqueOrThrow({ where: { id: trigger.id } }),
      TRIGGER_ADMIN_AUDIENCE)
  }

  return inTransaction(prisma, async (tx) => {
    if (hasTodoTemplateReference(normalizedConfig)) await acquireAgentTodoAgentLock(tx, agentId)
    return create(tx)
  })
}

const hasTodoTemplateReference = (config: Record<string, unknown>): boolean =>
  Object.hasOwn(config, 'todoTemplateId')

/**
 * The `ticket_changed` create: resolved, checked and written in one
 * transaction, because the one-pickup-per-column check holds the board's lock
 * until the new row commits. The scope columns are the resolved project and
 * board, which is how the dispatcher finds the trigger.
 */
const createTicketChangedTrigger = async (
  prisma: PrismaClient,
  input: {
    agent: { id: string; name: string; organizationId: string }
    authorship: Record<string, unknown>
    clientConfig: Record<string, unknown>
    input: CreateAgentTriggerInput
    launchOrigin?: ScheduledTriggerLaunchOrigin
    actorContext?: AuthorizedActionContext
    ownerGrant?: PrivateTicketOwnerGrant
  },
): Promise<AgentTriggerRecord | null> => prisma.$transaction(async (tx) => {
  if (input.launchOrigin && !await verifyTriggerLaunchOrigin(tx, input.launchOrigin, input.actorContext)) return null
  const resolved = await resolveTicketChangedTrigger(tx, {
    agent: input.agent,
    ownerGrant: input.ownerGrant,
    config: input.clientConfig,
    enabled: input.input.enabled ?? true,
    nextRunAt: input.input.nextRunAt,
    targetChannelId: input.input.targetChannelId,
    targetThreadId: input.input.targetThreadId,
  })
  const target = await resolveExecutionTarget(tx, input.agent.id, { targetChannelId: resolved.targetChannelId })
  if (!target) return null
  const trigger = await tx.agentTrigger.create({
    data: {
      agentId: input.agent.id,
      type: 'ticket_changed',
      enabled: input.input.enabled ?? true,
      status: input.input.enabled === false ? 'paused' : 'active',
      name: input.input.name,
      description: input.input.description,
      config: { ...resolved.config, ...input.authorship } as Prisma.InputJsonValue,
      scopeBoardId: resolved.scopeBoardId,
      scopeProjectId: resolved.scopeProjectId,
      targetChannelId: target.channelId,
      // A ticket trigger opens one work thread per ticket in its channel and
      // has no fixed thread: nothing may start a run for it in the channel's
      // General thread, a hand fire included (`dispatchAgentTrigger` refuses).
      targetThreadId: null,
    },
  })
  if (resolved.config.boardResearch) {
    const authorization = await captureBoardResearchAuthorization(tx, {
      actor: input.actorContext, organizationId: input.agent.organizationId,
      projectId: resolved.scopeProjectId, boardId: resolved.scopeBoardId,
      researcherAgentId: input.agent.id, policy: resolved.config.boardResearch,
      ruleConfig: resolved.config, targetChannelId: target.channelId,
    })
    await tx.agentTrigger.update({ where: { id: trigger.id }, data: { config: {
      ...resolved.config, ...input.authorship, boardResearchAuthorization: authorization,
    } as unknown as Prisma.InputJsonValue } })
    if (input.input.enabled !== false) await enqueueBoardResearchDispatch(tx, {
      organizationId: input.agent.organizationId, triggerId: trigger.id, causeId: authorization.id,
    })
  }
  return mapTriggerRecord(trigger, TRIGGER_ADMIN_AUDIENCE)
})

/**
 * The `document_changed` create: resolved and checked first, field by field
 * (`resolveDocumentChangedTrigger` — the space readable by the whole channel,
 * by the agent and by the person setting it up), then written with its
 * project scope, which is how a saved version finds the trigger. Like a
 * ticket trigger it has no fixed thread: each document is reviewed in its own
 * thread of the target channel, or in its ticket's work thread.
 */
const createDocumentChangedTrigger = async (
  prisma: PrismaClient,
  input: {
    agent: { id: string; name: string; organizationId: string }
    author: { userId: string; uoaIdentity?: UoaSessionIdentity } | null
    authorship: Record<string, unknown>
    clientConfig: Record<string, unknown>
    input: CreateAgentTriggerInput
  },
): Promise<AgentTriggerRecord | null> => {
  if (!input.author) {
    throw new TriggerConfigRefusalError([{ path: 'config', reason: DOCUMENT_TRIGGER_NEEDS_A_PERSON }])
  }
  const resolved = await resolveDocumentChangedTrigger(prisma, {
    agent: input.agent,
    author: input.author,
    config: input.clientConfig,
    nextRunAt: input.input.nextRunAt,
    targetChannelId: input.input.targetChannelId,
    targetThreadId: input.input.targetThreadId,
  })
  const target = await resolveExecutionTarget(prisma, input.agent.id, { targetChannelId: resolved.targetChannelId })
  if (!target) return null
  const trigger = await prisma.$transaction(async tx => {
    const createdAt = await documentTriggerCreationTime(tx, resolved.scopeProjectId, resolved.config.spaceId)
    return tx.agentTrigger.create({ data: {
      agentId: input.agent.id,
      createdAt,
      type: 'document_changed',
      enabled: input.input.enabled ?? true,
      status: input.input.enabled === false ? 'paused' : 'active',
      name: input.input.name,
      description: input.input.description,
      config: { ...resolved.config, ...input.authorship } as Prisma.InputJsonValue,
      scopeProjectId: resolved.scopeProjectId,
      targetChannelId: target.channelId,
      targetThreadId: null,
    } })
  })
  return mapTriggerRecord(trigger, TRIGGER_ADMIN_AUDIENCE)
}
