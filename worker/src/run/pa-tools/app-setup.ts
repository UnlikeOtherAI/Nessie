import { consumeActorHumanAuthority } from '@nessie/runtime'
import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import {
  AppConnectionRequestConsentSnapshotSchema,
  AppConnectRequestToolInputSchema,
  AppConnectRequestToolOutputSchema,
  AppSetupCardSchema,
  type AuthorizedActionContext,
  type AppStoreSafePresentation,
  type AppSummaryRecord,
} from '@nessie/schemas'
import {
  catalogOpenForOrganizationWhere,
  presentAppSummary,
  STORE_CATALOG_SELECT,
  storeCatalogWhere,
  type StoreCatalogRow,
} from '@nessie/mcp-manage'

import { createAgentMessage } from '../execute/agent-message.js'
import { applyRunReplyBookkeeping } from '../execute/lifecycle.js'
import { publishMessageCreated } from '../execute/realtime.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { requireActingUserId, resolveActingMember, resolveRunTeamId } from './access.js'

const OFFER_COOLDOWN_MS = 60_000
const OFFER_EXPIRY_MS = 30 * 60_000
// A request that has begun OAuth or is awaiting an App Management decision
// owns a live connection attempt. A later conversational offer must not hide
// it behind a new card while its external flow is still in progress.
export const SUPERSEDABLE_APP_CONNECTION_REQUEST_STATUSES = [
  'offered',
  'needs_secret',
  'needs_client',
  'selecting_resources',
  'awaiting_scope_upgrade',
] as const

export type LiveMember = {
  actorContext: AuthorizedActionContext
  role: string
  userId: string
}

const toSafePresentation = (
  app: Pick<
    AppSummaryRecord,
    'authMethod' | 'displayName' | 'iconUrl' | 'id' | 'shortDescription' | 'toolCount' | 'trustLevel'
  >,
): AppStoreSafePresentation => ({
  authMethod: app.authMethod,
  capabilityCount: app.toolCount,
  catalogEntryId: app.id,
  displayName: app.displayName,
  iconUrl: app.iconUrl,
  shortDescription: app.shortDescription,
  trustLevel: app.trustLevel,
})

// Only candidates `loadVisibleCandidates` found open for the organisation reach
// here, so no lock is in force on any of them.
const presentCandidate = (row: StoreCatalogRow): AppStoreSafePresentation =>
  toSafePresentation(presentAppSummary(row, {
    connectionStatuses: [],
    locks: [],
    serverUnreachable: false,
  }))

const requireLiveOfferContext = (
  context: BuiltinToolRuntimeContext,
): string => {
  const userId = requireActingUserId(context)
  if (context.run.interactive !== true || context.run.originatingUserId !== userId) {
    throw new Error('App connection cards require the requesting person’s live conversation.')
  }
  return userId
}

const requireUniqueCandidates = (candidateCatalogEntryIds: readonly string[]): void => {
  if (new Set(candidateCatalogEntryIds).size !== candidateCatalogEntryIds.length) {
    throw new Error('Each app choice must be different.')
  }
}

export const resolveLiveOfferContext = async (
  tx: Prisma.TransactionClient,
  context: BuiltinToolRuntimeContext,
  userId: string,
  prepared: LiveMember,
): Promise<LiveMember> => {
  const [organization, channel, agent] = await Promise.all([
    tx.organization.findUnique({ where: { id: context.channel.organizationId }, select: { externalOrgId: true } }),
    tx.channel.findFirst({
      where: {
        id: context.channel.id,
        organizationId: context.channel.organizationId,
        members: { some: { userId } },
      },
      select: { members: { select: { userId: true } } },
    }),
    tx.agent.findFirst({
      where: {
        bindings: { some: { channelId: context.channel.id } },
        id: context.agentId,
        organizationId: context.channel.organizationId,
      },
      select: { id: true },
    }),
  ])

  const actor = prepared.actorContext
  if (!organization || !channel || !agent || prepared.userId !== userId
    || actor.tenant.organizationId !== context.channel.organizationId
    || actor.tenant.teamId !== resolveRunTeamId(context)
    || actor.actor.actorType !== 'user' || actor.actor.actorId !== userId
    || JSON.stringify(actor.actionContext.uoaIdentity)
      !== JSON.stringify(context.actorContext.actionContext.uoaIdentity)) {
    throw new Error('You or this agent no longer have access to this conversation.')
  }
  if (organization.externalOrgId) {
    const admission = await consumeActorHumanAuthority(tx, prepared.actorContext)
    if (admission.status !== 'allowed' || admission.entitlements.kind !== 'uoa') {
      throw new Error('The original author must authorize this app connection again.')
    }
    return { ...prepared, role: admission.entitlements.organizationRole }
  }
  const membership = await tx.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId: context.channel.organizationId, userId } },
    select: { deactivatedAt: true, role: true },
  })
  if (!membership?.role || membership.deactivatedAt) {
    throw new Error('Your access to this organisation is not active, so I cannot offer an app connection.')
  }
  return { ...prepared, role: membership.role }
}

/**
 * The catalogue entries a connection card may offer this member: visible in
 * the store, not locked for the organisation, not deprecated. `app_search`
 * reads the same condition, so it never returns an app the card would refuse.
 */
export const offerableCatalogWhere = (
  member: LiveMember,
  catalogEntryIds: readonly string[],
): Prisma.McpCatalogEntryWhereInput => {
  const actorContext = {
    ...member.actorContext,
    actor: {
      ...member.actorContext.actor,
      actorId: member.userId,
      actorType: 'user' as const,
      roles: [member.role],
    },
  }
  return {
    AND: [
      storeCatalogWhere(actorContext),
      // Not locked for this organisation: no flag, and no lock of its own.
      catalogOpenForOrganizationWhere(actorContext.tenant.organizationId),
      {
        id: { in: [...catalogEntryIds] },
        status: { not: 'deprecated' },
      },
    ],
  }
}

/** What the tool says when it did not park the run, because a built-in app connects on its own page. */
export const BUILTIN_APP_CONNECT_NOTE = 'This app connects on its own page in Nessie, so the run did not pause. '
  + 'Tell the person you will carry on when they say it is connected.'

/**
 * Whether the offer parks the run. A built-in app connects on its
 * Integrations page, and nothing there tells a waiting run when it is done,
 * so an offer that includes one never waits and says so instead.
 */
export const appConnectOffer = (requestedWait: boolean | undefined, offersBuiltin: boolean):
{ wait: boolean; note?: string } =>
  offersBuiltin ? { wait: false, note: BUILTIN_APP_CONNECT_NOTE } : { wait: requestedWait === true }

const loadVisibleCandidates = async (
  tx: Prisma.TransactionClient,
  member: LiveMember,
  candidateCatalogEntryIds: readonly string[],
): Promise<{ candidates: AppStoreSafePresentation[]; builtin: boolean }> => {
  const rows = await tx.mcpCatalogEntry.findMany({
    where: offerableCatalogWhere(member, candidateCatalogEntryIds),
    select: STORE_CATALOG_SELECT,
  })
  const byId = new Map(rows.map((row) => [row.id, presentCandidate(row)]))
  const candidates = candidateCatalogEntryIds.flatMap((id) => {
    const candidate = byId.get(id)
    return candidate ? [candidate] : []
  })
  if (candidates.length !== candidateCatalogEntryIds.length) {
    throw new Error('One or more selected Apps are no longer available to you.')
  }
  // A built-in app connects on its Integrations page, which tells no waiting run when it is done.
  return { candidates, builtin: rows.some((row) => row.distribution === 'builtin') }
}

export const runAppConnectRequestTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const parsedArgs = AppConnectRequestToolInputSchema.parse(input)
  requireUniqueCandidates(parsedArgs.candidateCatalogEntryIds)
  const userId = requireLiveOfferContext(context)
  const runContext = context.runContext
  if (!runContext) {
    throw new Error('Unable to resolve the current conversation.')
  }
  const preparedMember = await resolveActingMember(context)

  const requestId = randomUUID()
  const result = await context.prisma.$transaction(async (tx) => {
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(
        hashtextextended(${`app-connect:${userId}:${context.agentId}:${context.run.threadId}`}, 0)
      )
    `
    const member = await resolveLiveOfferContext(tx, context, userId, preparedMember)
    const { candidates, builtin } = await loadVisibleCandidates(
      tx,
      member,
      parsedArgs.candidateCatalogEntryIds,
    )
    const args = { ...parsedArgs, wait: appConnectOffer(parsedArgs.wait, builtin).wait }
    const now = new Date()
    const activeRequest = await tx.agentAppConnectionRequest.findFirst({
      where: {
        agentId: context.agentId,
        requestedByUserId: userId,
        recoveryCredentialRef: null,
        status: { in: [...SUPERSEDABLE_APP_CONNECTION_REQUEST_STATUSES] },
        threadId: context.run.threadId,
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, offerCooldownUntil: true },
    })
    if (activeRequest && activeRequest.offerCooldownUntil > now) {
      if (args.wait) await tx.agentAppConnectionRequest.update({ where: { id: activeRequest.id }, data: {
        originRunId: context.run.id, originTriggerMessageId: context.run.messageId,
        resumeState: { wait: true, actorContext: context.actorContext,
          interactive: context.run.interactive ?? false, messageId: context.run.messageId } as Prisma.InputJsonValue,
      } })
      return { builtin, kind: 'existing' as const, requestId: activeRequest.id }
    }
    if (activeRequest) {
      await tx.agentAppConnectionRequest.update({
        where: { id: activeRequest.id },
        data: { completedAt: now, status: 'superseded' },
      })
    }

    const snapshot = AppConnectionRequestConsentSnapshotSchema.parse({
      agent: { id: context.agentId, name: runContext.agent.name },
      candidates,
      scope: { label: 'Only you', scopeId: userId, scopeType: 'user' },
    })
    const card = AppSetupCardSchema.parse({
      card: { kind: 'app_connect_request', requestId, schemaVersion: 1 },
    })
    const message = await createAgentMessage(tx, runContext, {
      agentId: context.agentId,
      // The agent's own line, in the person's language. A waiting run posts
      // nothing else until they connect, so this is where it says why.
      content: args.reason,
      metadata: { appSetupCard: card } as Prisma.InputJsonValue,
      role: 'assistant',
      threadId: context.run.threadId,
      ...(runContext.replyRootMessageId
        ? { rootMessageId: runContext.replyRootMessageId }
        : {}),
    })
    await tx.agentAppConnectionRequest.create({
      data: {
        agentId: context.agentId,
        candidateCatalogEntryIds: [...args.candidateCatalogEntryIds],
        consentSnapshot: snapshot as Prisma.InputJsonValue,
        expiresAt: new Date(now.getTime() + OFFER_EXPIRY_MS),
        id: requestId,
        messageId: message.id,
        offerCooldownUntil: new Date(now.getTime() + OFFER_COOLDOWN_MS),
        organizationId: context.channel.organizationId,
        originRunId: context.run.id,
        resumeState: {
          wait: args.wait ?? false,
          actorContext: context.actorContext,
          interactive: context.run.interactive ?? false,
          messageId: context.run.messageId,
        } as Prisma.InputJsonValue,
        originTriggerMessageId: context.run.messageId,
        requestedByUserId: userId,
        scopeId: userId,
        scopeType: 'user',
        threadId: context.run.threadId,
      },
    })
    return { builtin, kind: 'created' as const, message, requestId }
  })

  if (result.kind === 'created') {
    const reply = runContext.replyRootMessageId
      ? await applyRunReplyBookkeeping(
        context.prisma,
        runContext,
        result.message.createdAt,
      )
      : undefined
    await publishMessageCreated(context.realtimeTransport, runContext, {
      content: result.message.content,
      messageId: result.message.id,
      role: 'assistant',
      ...(result.message.basis.length > 0 ? { restricted: true } : {}),
      ...(reply ? { reply } : {}),
    })
  }

  const offer = appConnectOffer(parsedArgs.wait, result.builtin)
  const output = AppConnectRequestToolOutputSchema.parse({
    status: 'offered',
    ...(offer.note ? { note: offer.note } : {}),
  })
  return {
    ...(offer.wait ? { pendingInput: { appConnectionRequestId: result.requestId } } : {}),
    inputSummary: `candidates=${parsedArgs.candidateCatalogEntryIds.length}`,
    outputPreview: JSON.stringify(output),
    toolName: 'app_connect_request',
  }
}
