import { channelInTeamWhere, isSelectedTeam, selectedTeamIdOf, teamViewerOf } from '@nessie/db'
import type { PrismaClient } from '@prisma/client'
import { consumeActorHumanAuthority, resolveLiveEntitlementDecision, type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import {
  builtinIntegrationPaths,
  loadAppClassifications,
  loadBuiltinApps,
  mcpRegistryDescriptorName,
  mcpRegistryDescriptorFingerprint,
  isMcpOperationAllowed,
  presentAppSummary,
  STORE_CATALOG_SELECT,
  storeCatalogWhere,
} from '@nessie/mcp-manage'
import {
  AppConnectionRequestConsentSnapshotSchema,
  AppSetupCardPresenterSchema,
  appTrustState,
  type AppSetupCardPresenter,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import { getAppConnectionRecoveryState } from './app-connection-recovery-state.js'

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}

const currentAppConnectionActor = async (prisma: PrismaClient, actor: AuthorizedActionContext):
Promise<AuthorizedActionContext | null> => {
  const organizationId = actor.tenant.organizationId
  const userId = actor.actor.actorId
  const teamId = selectedTeamIdOf(actor.tenant)
  if (actor.actor.actorType !== 'user' || !isSelectedTeam(teamId)) return null
  const organization = await prisma.organization.findUnique({ where: { id: organizationId },
    select: { externalOrgId: true } })
  const current = organization?.externalOrgId ? await consumeActorHumanAuthority(prisma, actor)
    : await resolveLiveEntitlementDecision(prisma, { organizationId, userId,
      uoaIdentity: actor.actionContext.uoaIdentity })
  if (current.status === 'unavailable' || current.status === 'expired') throw Object.assign(
    new Error('Your team access is temporarily unavailable.'), { statusCode: 503, authorityStatus: 'unavailable' })
  if (current.status !== 'allowed') return null
  let role: string
  if (current.entitlements.kind === 'uoa') {
    if (!current.entitlements.teamIds.includes(teamId)) return null
    role = current.entitlements.organizationRole
  } else {
    const [member, teamMember] = await Promise.all([
      prisma.organizationMember.findFirst({ where: { organizationId, userId, deactivatedAt: null },
        select: { role: true } }),
      prisma.teamMember.findFirst({ where: { userId, teamId,
        team: { project: { organizationId } } }, select: { id: true } }),
    ])
    if (!member || !teamMember || !member.role) return null
    role = member.role
  }
  return { ...actor, actor: { ...actor.actor, roles: [role] } }
}

/** Fail before claim locks; the returned read options carry no authority. Locked reads consume again. */
export const prepareAppConnectionPresenterRead = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, _requestId: string,
): Promise<ResolveLiveEntitlementsDeps> => {
  if (!await currentAppConnectionActor(prisma, actor)) throw Object.assign(new Error('Your team access has changed.'),
    { statusCode: 403, authorityStatus: 'denied' })
  return {}
}

type ProjectedTool = {
  description: string
  id: string
  inputSchema: unknown
  metadata: unknown
  outputSchema: unknown
  toolId: string
  transportConfig: unknown
}

const toolIsAvailableToAgent = (
  entry: ProjectedTool,
  toolPolicy: unknown,
  grants: readonly { config: unknown; state: string; toolId: string }[],
  agentId: string,
  scopeType: string,
): boolean => {
  const name = mcpRegistryDescriptorName(entry)
  if (!name) return false
  const fingerprint = mcpRegistryDescriptorFingerprint(entry, name)
  return isMcpOperationAllowed(record(toolPolicy) as Record<string, boolean>, entry.id, scopeType,
    entry.metadata, grants.filter((grant) => grant.toolId === entry.id).map((grant) => ({ ...grant, agentId })),
    agentId, fingerprint)
}

/**
 * Viewer-safe projection of a conversational app request.
 *
 * The card message deliberately contains only the request pointer. This
 * service is the sole reader that turns that pointer into presentable state,
 * so a different member cannot learn who authenticated an account, which
 * connection backs it, or an OAuth URL by loading an old message.
 */
export const getAppConnectionRequestPresenter = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  requestId: string,
  entitlementDeps?: ResolveLiveEntitlementsDeps,
): Promise<AppSetupCardPresenter | null> => {
  const currentActor = await currentAppConnectionActor(prisma, actorContext)
  if (!currentActor) return null
  actorContext = currentActor

  const organizationId = actorContext.tenant.organizationId
  const userId = actorContext.actor.actorId
  const request = await prisma.agentAppConnectionRequest.findFirst({
    where: {
      id: requestId,
      organizationId,
      requestedByUserId: userId,
      thread: { channel: { ...channelInTeamWhere(selectedTeamIdOf(actorContext.tenant), teamViewerOf(actorContext)) } },
    },
    select: {
      agent: {
        select: {
          agentKind: true,
          bindings: { select: { channelId: true } },
          id: true,
          systemManaged: true,
          toolPolicy: true,
        },
      },
      agentId: true,
      threadId: true,
      mcpInstanceId: true,
      recoveryCredentialRef: true,
      recoveryResumedAt: true,
      candidateCatalogEntryIds: true,
      consentSnapshot: true,
      expiresAt: true,
      failureCode: true,
      id: true,
      mcpInstance: {
        select: {
          lifecycleState: true,
          transportConfig: true,
          scopeType: true,
          scopeId: true,
          toolRegistryEntries: {
            where: { enabled: true, status: 'active' },
            select: {
              description: true,
              id: true,
              inputSchema: true,
              metadata: true,
              outputSchema: true,
              toolId: true,
              transportConfig: true,
            },
          },
        },
      },
      requestedByUser: {
        select: {
          organizationMembers: {
            where: { organizationId, deactivatedAt: null },
            select: { id: true },
          },
        },
      },
      selectedCatalogEntryId: true,
      status: true,
      thread: {
        select: {
          channel: {
            select: {
              dmKey: true,
              id: true,
              members: { select: { userId: true } },
              systemChannelType: true,
            },
          },
        },
      },
    },
  })

  if (!request) return null
  if (request.requestedByUser.organizationMembers.length !== 1) return null

  const snapshot = AppConnectionRequestConsentSnapshotSchema.safeParse(request.consentSnapshot)
  if (!snapshot.success || snapshot.data.agent.id !== request.agentId) return null
  if (
    snapshot.data.candidates.length !== request.candidateCatalogEntryIds.length
    || snapshot.data.candidates.some(
      (candidate, index) => candidate.catalogEntryId !== request.candidateCatalogEntryIds[index],
    )
  ) {
    return null
  }

  const channel = request.thread.channel
  const hasLiveConversationAccess =
    channel.members.some((member) => member.userId === userId)
    && request.agent.id === request.agentId
    && request.agent.bindings.some((binding) => binding.channelId === channel.id)
  if (!hasLiveConversationAccess) return null

  // The consent snapshot fixes the app choices. A registry probe can learn
  // OAuth later and a curator can review an app, so the authentication fact
  // and the trust state come from each current store entry, after proving this
  // requester can still read the conversation and that entry. Trust is the
  // Apps page's own decision over the same inputs.
  const currentRows = await prisma.mcpCatalogEntry.findMany({
    where: {
      AND: [
        storeCatalogWhere(actorContext),
        { id: { in: request.candidateCatalogEntryIds } },
      ],
    },
    select: STORE_CATALOG_SELECT,
  })
  const [classifications, builtinApps] = await Promise.all([
    loadAppClassifications(prisma, currentRows.map((row) => row.id)),
    // A built-in candidate connects on its Integrations page, so the card opens that page.
    loadBuiltinApps(prisma, { id: { in: currentRows.map((row) => row.id) } }),
  ])
  const integrationPaths = builtinIntegrationPaths(builtinApps)
  const currentById = new Map(currentRows.map((row) => [row.id, presentAppSummary(row, {
    classification: classifications.get(row.id), connectionStatuses: [], locks: [], serverUnreachable: false,
  })]))
  const candidates = snapshot.data.candidates.map((candidate) => {
    const current = currentById.get(candidate.catalogEntryId)
    return {
      ...candidate,
      authMethod: current?.authMethod ?? candidate.authMethod,
      // Only an app that declares connection fields carries them; absent means none.
      ...(current?.connectionFields?.length ? { connectionFields: current.connectionFields } : {}),
      ...(current?.fieldsBeforeConnect ? { fieldsBeforeConnect: true as const } : {}),
      // An entry this requester can no longer see is vouched for by nobody.
      trust: current ? appTrustState(current) : 'notReviewed' as const,
      ...(current && integrationPaths.has(candidate.catalogEntryId)
        ? { integrationPath: integrationPaths.get(candidate.catalogEntryId) } : {}),
    }
  })

  const recoveryState = request.recoveryCredentialRef
    ? await getAppConnectionRecoveryState(prisma, actorContext, request, entitlementDeps) : null
  if (request.recoveryCredentialRef && !recoveryState) return null

  const projectedTools = request.mcpInstance?.toolRegistryEntries ?? []
  const grants = projectedTools.length === 0
    ? []
    : await prisma.toolGrant.findMany({
        where: {
          agentId: request.agentId,
          roleId: null,
          toolId: { in: projectedTools.map((tool) => tool.id) },
        },
        select: { config: true, state: true, toolId: true },
      })
  const agentCanUseConnectedApp = projectedTools.some((tool) => toolIsAvailableToAgent(
    tool, request.agent.toolPolicy, grants, request.agentId, request.mcpInstance?.scopeType ?? 'organization',
  ))
  const expired = request.expiresAt.getTime() <= Date.now()
  const completedConnectionStatus = request.mcpInstance?.lifecycleState === 'active'
    ? projectedTools.length === 0 || agentCanUseConnectedApp
      ? 'ready'
      : 'awaiting_grant'
    : request.mcpInstance?.lifecycleState === 'error'
      ? 'failed'
      : null
  const baseStatus = expired && request.status === 'offered'
    ? 'expired'
    : completedConnectionStatus
      && ['connecting', 'awaiting_grant', 'ready'].includes(request.status)
      ? completedConnectionStatus
      : request.status
  const status = recoveryState
    ? recoveryState.recovered
      ? projectedTools.length > 0 && !agentCanUseConnectedApp ? 'awaiting_grant' : 'ready'
      : request.status
    : baseStatus
  const detail = status === 'ready' && projectedTools.length === 0
    ? 'Connected, but this app did not expose any capabilities for the assistant to use.'
    : status === 'awaiting_grant'
      ? 'Connected, but this agent’s access is switched off in App Management.'
      : null
  const action = recoveryState
    ? request.recoveryResumedAt ? 'none' : recoveryState.recovered
      ? status === 'ready' && recoveryState.recovery.pausedRoutineCount > 0 ? 'resume' : 'none'
      : status === 'connecting' || status === 'needs_secret' ? 'none' : 'reconnect'
    : status === 'offered' ? 'begin' : status === 'failed' ? 'reconnect' : 'none'

  return AppSetupCardPresenterSchema.parse({
    action,
    agent: snapshot.data.agent,
    candidates,
    detail,
    expiresAt: request.expiresAt.toISOString(),
    failureCode: status === 'failed' ? request.failureCode ?? 'CONNECTION_FAILED' : request.failureCode,
    ...(recoveryState ? { recovery: recoveryState.recovery } : {}),
    resources: (Array.isArray(record(request.mcpInstance?.transportConfig).resources)
      ? record(request.mcpInstance?.transportConfig).resources as { id: string; name: string }[] : [])
      .map((resource) => ({ id: resource.id, label: resource.name })),
    requestId: request.id,
    scope: {
      label: snapshot.data.scope.label,
      scopeType: snapshot.data.scope.scopeType,
    },
    selectedCatalogEntryId: request.selectedCatalogEntryId,
    status,
  })
}
