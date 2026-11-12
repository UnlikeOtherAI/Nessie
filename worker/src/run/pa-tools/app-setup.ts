import { consumeActorHumanAuthority } from '@nessie/runtime'
import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import {
  AppConnectionRequestConsentSnapshotSchema,
  AppConnectRequestToolInputSchema,
  AppConnectRequestToolOutputSchema,
  AppSearchToolInputSchema,
  AppSearchToolOutputSchema,
  AppSetupCardSchema,
  type AuthorizedActionContext,
  type AppStoreSafePresentation,
  type AppSummaryRecord,
} from '@nessie/schemas'
import {
  canStartOAuthForInstance,
  mcpRoleFromRoles,
  catalogOpenForOrganizationWhere,
  listStoreApps,
  presentAppSummary,
  STORE_CATALOG_SELECT,
  storeCatalogWhere,
  type StoreCatalogRow,
  type McpInstanceRow,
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

type LiveMember = {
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

export const requireLiveOfferContext = (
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

const loadVisibleCandidates = async (
  tx: Prisma.TransactionClient,
  member: LiveMember,
  candidateCatalogEntryIds: readonly string[],
): Promise<AppStoreSafePresentation[]> => {
  const actorContext = {
    ...member.actorContext,
    actor: {
      ...member.actorContext.actor,
      actorId: member.userId,
      actorType: 'user' as const,
      roles: [member.role],
    },
  }
  const rows = await tx.mcpCatalogEntry.findMany({
    where: {
      AND: [
        storeCatalogWhere(actorContext),
        // Not locked for this organisation: no flag, and no lock of its own.
        catalogOpenForOrganizationWhere(actorContext.tenant.organizationId),
        {
          id: { in: [...candidateCatalogEntryIds] },
          status: { not: 'deprecated' },
        },
      ],
    },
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
  return candidates
}

export const runAppSearchTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = AppSearchToolInputSchema.parse(input)
  const member = await resolveActingMember(context)
  const result = await listStoreApps(context.prisma, member.actorContext, { query: args.query })
  const output = AppSearchToolOutputSchema.parse({
    apps: result.apps.slice(0, args.limit ?? 5).map(toSafePresentation),
  })
  return {
    inputSummary: `query=${JSON.stringify(args.query)} limit=${args.limit ?? 5}`,
    outputPreview: JSON.stringify(output),
    toolName: 'app_search',
  }
}

export const runAppConnectRequestTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  connection?: McpInstanceRow,
): Promise<ToolExecutionResult> => {
  const args = AppConnectRequestToolInputSchema.parse(input)
  requireUniqueCandidates(args.candidateCatalogEntryIds)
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
    if (connection && (!await canStartOAuthForInstance(tx as unknown as typeof context.prisma,
      member.actorContext.tenant.organizationId, userId, connection, resolveRunTeamId(context),
      mcpRoleFromRoles([member.role]), member.actorContext))) {
      throw new Error('You do not have access to this connection.')
    }
    const candidates = await loadVisibleCandidates(
      tx,
      member,
      args.candidateCatalogEntryIds,
    )
    const now = new Date()
    const activeRequest = await tx.agentAppConnectionRequest.findFirst({
      where: {
        agentId: context.agentId,
        requestedByUserId: userId,
        recoveryCredentialRef: null,
        ...(connection ? { mcpInstanceId: connection.id } : {}),
        status: { in: connection ? ['offered', 'connecting', 'needs_secret', 'needs_client', 'selecting_resources']
          : [...SUPERSEDABLE_APP_CONNECTION_REQUEST_STATUSES] },
        threadId: context.run.threadId,
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, offerCooldownUntil: true },
    })
    if (activeRequest && (connection || activeRequest.offerCooldownUntil > now)) {
      if (args.wait) await tx.agentAppConnectionRequest.update({ where: { id: activeRequest.id }, data: {
        originRunId: context.run.id, originTriggerMessageId: context.run.messageId,
        resumeState: { wait: true, actorContext: context.actorContext,
          interactive: context.run.interactive ?? false, messageId: context.run.messageId } as Prisma.InputJsonValue,
      } })
      return { kind: 'existing' as const, requestId: activeRequest.id }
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
      scope: connection ? { label: connection.scopeType, scopeId: connection.scopeId, scopeType: connection.scopeType }
        : { label: 'Only you', scopeId: userId, scopeType: 'user' },
    })
    const card = AppSetupCardSchema.parse({
      card: { kind: 'app_connect_request', requestId, schemaVersion: 1 },
    })
    const message = await createAgentMessage(tx, runContext, {
      agentId: context.agentId,
      content: 'Choose an app to connect in the card below.',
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
        scopeId: snapshot.scope.scopeId,
        scopeType: snapshot.scope.scopeType,
        ...(connection ? { mcpInstanceId: connection.id, connectionBackend: 'mcp' as const,
          selectedCatalogEntryId: connection.catalogEntryId } : {}),
        threadId: context.run.threadId,
      },
    })
    return { kind: 'created' as const, message, requestId }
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

  const output = AppConnectRequestToolOutputSchema.parse({ status: 'offered' })
  return {
    ...(args.wait ? { pendingInput: { appConnectionRequestId: result.requestId } } : {}),
    inputSummary: `candidates=${args.candidateCatalogEntryIds.length}`,
    outputPreview: JSON.stringify(output),
    toolName: 'app_connect_request',
  }
}
