import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { TeamScopeError } from '@nessie/db'
import { createSystemAuthoredMessage } from '@nessie/team-admin'
import { assertOriginalMcpCredentialUse, freshTeamAuthority, readOriginalMcpExecution,
  recheckOriginalMcpExecution, publishMessageEnvelope,
  type OriginalMcpCredentialUseProjection, type OriginalMcpExecution,
  type OriginalMcpExecutionParents, type MessageEnvelopePublisher } from '@nessie/runtime'
import { AppConnectionRequestConsentSnapshotSchema, parseChannelId } from '@nessie/schemas'
import { STORE_CATALOG_SELECT, presentAppSummary } from './app-presenter.js'
import type { CredentialUse } from '../mcp-credential-health.js'
import { assertMcpCredentialUseInTransaction as assertTransactionUse } from '../mcp-credential-use-transaction.js'

declare const capturedOffer: unique symbol
type CapturedRecoveryOffer = Readonly<{ [capturedOffer]: true }>
type RecoveryDestination = { receipt: CredentialUse; use: OriginalMcpCredentialUseProjection;
  execution: OriginalMcpExecution; parents: OriginalMcpExecutionParents }
const destinations = new WeakMap<object, RecoveryDestination>()

/** Package-private capture. No caller conversation, person, run or source tuple can choose a card. */
export const captureAppRecoveryOffer = async (receipt: CredentialUse): Promise<CapturedRecoveryOffer | null> => {
  const use = await assertOriginalMcpCredentialUse(receipt)
  const original = await freshTeamAuthority()
  if (original.scope.authorityKind !== 'job_claim') return null
  const execution = await readOriginalMcpExecution()
  const parents = await recheckOriginalMcpExecution(execution)
  // Shared credentials may fail in an autonomous agent run; that creates no
  // permission to choose a human's old conversation or session for a card.
  if (!parents.userId) return null
  await assertOriginalMcpCredentialUse(receipt)
  const capture = Object.freeze({}) as CapturedRecoveryOffer
  destinations.set(capture, { receipt, use, execution, parents })
  return capture
}

/** Fixed live-source card write, before any terminal source transition. */
export const persistAppRecoveryOffer = async (
  tx: Prisma.TransactionClient, use: OriginalMcpCredentialUseProjection, capture: CapturedRecoveryOffer,
) => {
  const retained = destinations.get(capture)
  if (!retained || (['useReceiptId', 'instanceId', 'credentialRef', 'credentialMintId', 'credentialEpoch', 'triggerId'] as const)
    .some((field) => retained.use[field] !== use[field])) {
    throw new TeamScopeError('An actual original recovery destination is required.')
  }
  const { parents } = retained
  const userId = parents.userId
  if (!userId) throw new TeamScopeError()
  await assertTransactionUse(tx, use)
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(
    ${`mcp-recovery:${parents.runId}:${use.instanceId}:${use.credentialEpoch}`}, 0))`
  await assertTransactionUse(tx, use)
  const existing = await tx.agentAppConnectionRequest.findFirst({
    where: { mcpInstanceId: use.instanceId, recoveryCredentialEpoch: use.credentialEpoch,
      originRunId: parents.runId, requestedByUserId: userId, agentId: parents.agentId, threadId: parents.threadId },
    select: { id: true },
  })
  await assertTransactionUse(tx, use)
  if (existing) return null
  const instance = await tx.mcpServerInstance.findFirst({
    where: { id: use.instanceId, organizationId: parents.organizationId, teamId: parents.teamId },
    select: { id: true, catalogEntry: { select: STORE_CATALOG_SELECT } },
  })
  await assertTransactionUse(tx, use)
  const thread = await tx.thread.findFirst({ where: { id: parents.threadId,
    channelId: parents.channelId, channel: { organizationId: parents.organizationId, teamId: parents.teamId } },
    select: { channelId: true } })
  await assertTransactionUse(tx, use)
  const agent = await tx.agent.findFirst({
    where: { id: parents.agentId, organizationId: parents.organizationId, teamId: parents.teamId, deletedAt: null },
    select: { id: true, name: true },
  })
  await assertTransactionUse(tx, use)
  if (!instance || !thread || !agent) throw new TeamScopeError()
  const app = presentAppSummary(instance.catalogEntry, {
    connectionStatuses: [], locks: [], serverUnreachable: false,
  })
  const snapshot = AppConnectionRequestConsentSnapshotSchema.parse({
    agent: { id: agent.id, name: agent.name },
    candidates: [{ authMethod: app.authMethod, capabilityCount: app.toolCount, catalogEntryId: app.id,
      displayName: app.displayName, iconUrl: app.iconUrl, shortDescription: app.shortDescription,
      trustLevel: app.trustLevel }],
    scope: { label: 'Your connection', scopeId: userId, scopeType: 'user' },
  })
  const id = randomUUID()
  const now = new Date()
  const message = await createSystemAuthoredMessage(tx, {
    agentId: agent.id, content: 'A connected app needs attention. Use the card to reconnect and recover paused routines.',
    basisScopes: [{ scopeType: 'user', scopeId: userId }], followedByUserIds: [userId], role: 'assistant',
    threadId: parents.threadId,
    metadata: { appSetupCard: { card: { kind: 'app_connect_request', requestId: id, schemaVersion: 1 } } },
  })
  await assertTransactionUse(tx, use)
  await tx.agentAppConnectionRequest.create({ data: {
    id, organizationId: parents.organizationId, teamId: parents.teamId,
    agentId: agent.id, threadId: parents.threadId, messageId: message.id, originRunId: parents.runId,
    requestedByUserId: userId, candidateCatalogEntryIds: [app.id], consentSnapshot: snapshot,
    mcpInstanceId: instance.id, connectionBackend: 'mcp', recoveryCredentialRef: use.credentialRef,
    recoveryUseReceiptId: use.useReceiptId, recoveryCredentialEpoch: use.credentialEpoch,
    scopeType: 'user', scopeId: userId, status: 'offered',
    offerCooldownUntil: now, expiresAt: new Date(now.getTime() + 30 * 24 * 60 * 60_000),
  } })
  await assertTransactionUse(tx, use)
  return { message, channelId: thread.channelId, parents }
}

/** A private card for the actual original execution; an old trigger run is never a new destination. */
export const offerAppConnectionRecovery = async (
  prisma: PrismaClient, receipt: CredentialUse, realtime?: MessageEnvelopePublisher,
): Promise<void> => {
  const capture = await captureAppRecoveryOffer(receipt)
  if (!capture) throw new TeamScopeError('An original human execution is required for a recovery card.')
  const use = await assertOriginalMcpCredentialUse(receipt)
  const created = await prisma.$transaction(async (tx) => {
    const result = await persistAppRecoveryOffer(tx, use, capture)
    await assertTransactionUse(tx, use)
    return result
  })
  await publishAppRecoveryOffer(capture, created, realtime)
}

/** Live-source delivery only. A terminal rejection never calls this after its source retires. */
export const publishAppRecoveryOffer = async (
  capture: CapturedRecoveryOffer, created: Awaited<ReturnType<typeof persistAppRecoveryOffer>>,
  realtime?: MessageEnvelopePublisher,
): Promise<void> => {
  const retained = destinations.get(capture)
  if (!retained) throw new TeamScopeError()
  await assertOriginalMcpCredentialUse(retained.receipt)
  await recheckOriginalMcpExecution(retained.execution)
  if (created && realtime) {
    await publishMessageEnvelope(realtime, [{ kind: 'channel', channelId: parseChannelId(created.channelId) }], {
      channelId: created.channelId, threadId: created.parents.threadId,
      message: { id: created.message.id, agentId: created.parents.agentId, role: 'assistant', content: '', restricted: true },
    }, { idempotencyKey: `app-recovery-card:${created.message.id}` })
    await assertOriginalMcpCredentialUse(retained.receipt)
    await recheckOriginalMcpExecution(retained.execution)
  }
}
