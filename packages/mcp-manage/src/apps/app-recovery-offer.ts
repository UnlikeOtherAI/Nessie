import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { resolveChannelOwningTeamId } from '@nessie/db'
import { createSystemAuthoredMessage } from '@nessie/team-admin'
import { extractTriggerLaunchOrigin, isJsonRecord, isUoaDeploymentConfigured, prepareUoaEntitlementRead,
  publishMessageEnvelope, resolveLiveEntitlements, UoaEntitlementAuthorizationError,
  type MessageEnvelopePublisher, type PreparedUoaEntitlementRead } from '@nessie/runtime'
import { AppConnectionRequestConsentSnapshotSchema, parseChannelId } from '@nessie/schemas'
import { STORE_CATALOG_SELECT, type StoreCatalogRow } from './app-presenter.js'
import { presentAppSummary } from './app-presenter.js'
import type { CredentialUse } from '../mcp-credential-health.js'

export type RecoveryDestination = {
  agentId: string; threadId: string; userId: string; originRunId: string
}

/** Deliberate authority denial skips an offer; outage and unknown failures retry upstream. */
export const prepareRecoveryAuthorityRead = async <T>(prepare: () => Promise<T>): Promise<T | null> => {
  try {
    return await prepare()
  } catch (error) {
    if (error instanceof UoaEntitlementAuthorizationError && error.kind === 'denied') return null
    throw error
  }
}

/** Server-authored private card, serialized with failure recording's credential lock. */
export const offerAppConnectionRecovery = async (
  prisma: PrismaClient,
  use: CredentialUse & { organizationId: string; current?: RecoveryDestination },
  realtime?: MessageEnvelopePublisher,
): Promise<void> => {
  const dependencies = await prisma.agentTriggerMcpDependency.findMany({
    where: { instanceId: use.instanceId, credentialRef: use.credentialRef, pausedHealthRevision: { not: null },
      trigger: { agent: { organizationId: use.organizationId } } },
    include: { trigger: { include: { runs: { orderBy: { createdAt: 'desc' }, take: 1 } } } },
  })
  const destinations: RecoveryDestination[] = dependencies.flatMap(({ trigger }) => {
    const origin = extractTriggerLaunchOrigin(isJsonRecord(trigger.config) ? trigger.config : null)
    const run = trigger.runs[0]
    return origin?.userId && trigger.agentId && run
      ? [{ agentId: trigger.agentId, threadId: trigger.targetThreadId ?? run.threadId,
        userId: origin.userId, originRunId: run.id }] : []
  })
  if (use.current) destinations.push(use.current)
  for (const destination of destinations) {
    const organizationBefore = await prisma.organization.findUnique({
      where: { id: use.organizationId }, select: { externalOrgId: true },
    })
    if (!organizationBefore) continue
    const externalOrgIdBefore = organizationBefore.externalOrgId
    const bound = Boolean(externalOrgIdBefore)
    if (!bound && isUoaDeploymentConfigured()) throw new UoaEntitlementAuthorizationError('denied')
    let preparedUoaRead: PreparedUoaEntitlementRead | null = null
    if (bound) {
      preparedUoaRead = await prepareRecoveryAuthorityRead(() => prepareUoaEntitlementRead(prisma, {
          organizationId: use.organizationId, userId: destination.userId, allowStoredIdentity: true,
        }))
      // A deliberate denial does not offer a recovery card. A temporary UOA
      // outage or unexpected failure propagates to the caller's retry boundary.
      if (!preparedUoaRead) continue
    }
    const created = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mcp-recovery:${use.instanceId}:${use.credentialRef}:${destination.userId}:${destination.agentId}:${destination.threadId}`}, 0))`
      const existing = await tx.agentAppConnectionRequest.findFirst({
        where: { mcpInstanceId: use.instanceId, recoveryCredentialRef: use.credentialRef,
          requestedByUserId: destination.userId, agentId: destination.agentId, threadId: destination.threadId },
      })
      if (existing) return null
      const instance = await tx.mcpServerInstance.findFirst({
        where: { id: use.instanceId, organizationId: use.organizationId },
        include: { catalogEntry: { select: STORE_CATALOG_SELECT } },
      })
      const thread = await tx.thread.findFirst({ where: { id: destination.threadId,
        channel: { organizationId: use.organizationId, members: { some: { userId: destination.userId } },
          agentBindings: { some: { agentId: destination.agentId } } } },
        select: { channelId: true } })
      const entitlements = preparedUoaRead
        ? await resolveLiveEntitlements(tx, { organizationId: use.organizationId,
          userId: destination.userId, allowStoredIdentity: true }, { preparedUoaRead })
        : await resolveLiveEntitlements(tx, { organizationId: use.organizationId, userId: destination.userId })
      const organization = await tx.organization.findUnique({ where: { id: use.organizationId },
        select: { externalOrgId: true } })
      const agent = await tx.agent.findFirst({ where: { id: destination.agentId, organizationId: use.organizationId } })
      // A binding change during preparation invalidates this offer. Never
      // treat a now-unbound tenant as local after preparing a bound read (or
      // use a local read after the tenant became UOA-bound).
      if (!organization || organization.externalOrgId !== externalOrgIdBefore) return null
      const threadTeamId = thread ? await resolveChannelOwningTeamId(tx, {
        channelId: thread.channelId, organizationId: use.organizationId,
      }) : null
      const entitled = entitlements.kind === 'local'
        ? !organization?.externalOrgId && !bound
        : entitlements.kind === 'uoa' && Boolean(threadTeamId && entitlements.teamIds.includes(threadTeamId))
      if (!instance || !thread || !entitled || !agent) return null
      const app = presentAppSummary(instance.catalogEntry as StoreCatalogRow, {
        connectionStatuses: [], locks: [], serverUnreachable: false,
      })
      const snapshot = AppConnectionRequestConsentSnapshotSchema.parse({
        agent: { id: agent.id, name: agent.name },
        candidates: [{ authMethod: app.authMethod, capabilityCount: app.toolCount, catalogEntryId: app.id,
          displayName: app.displayName, iconUrl: app.iconUrl, shortDescription: app.shortDescription,
          trustLevel: app.trustLevel }],
        scope: { label: 'Your connection', scopeId: destination.userId, scopeType: 'user' },
      })
      const id = randomUUID()
      const now = new Date()
      const message = await createSystemAuthoredMessage(tx, {
        agentId: agent.id, content: 'A connected app needs attention. Use the card to reconnect and recover paused routines.',
        basisScopes: [{ scopeType: 'user', scopeId: destination.userId }],
        followedByUserIds: [destination.userId], role: 'assistant', threadId: destination.threadId,
        metadata: { appSetupCard: { card: { kind: 'app_connect_request', requestId: id, schemaVersion: 1 } } },
      })
      await tx.agentAppConnectionRequest.create({ data: {
        id, organizationId: use.organizationId, agentId: agent.id, threadId: destination.threadId,
        messageId: message.id, originRunId: destination.originRunId, requestedByUserId: destination.userId,
        candidateCatalogEntryIds: [app.id], consentSnapshot: snapshot,
        mcpInstanceId: instance.id, connectionBackend: 'mcp', recoveryCredentialRef: use.credentialRef,
        scopeType: 'user', scopeId: destination.userId, status: 'offered',
        offerCooldownUntil: now, expiresAt: new Date(now.getTime() + 30 * 24 * 60 * 60_000),
      } })
      return { message, channelId: thread.channelId }
    })
    if (created && realtime) {
      await publishMessageEnvelope(realtime, [{ kind: 'channel', channelId: parseChannelId(created.channelId) }], {
        channelId: created.channelId, threadId: destination.threadId,
        message: { id: created.message.id, agentId: destination.agentId, role: 'assistant',
          content: '', restricted: true },
      }, { idempotencyKey: `app-recovery-card:${created.message.id}` })
    }
  }
}
