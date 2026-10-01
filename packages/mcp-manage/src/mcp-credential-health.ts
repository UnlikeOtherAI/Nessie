import { Prisma, type PrismaClient } from '@prisma/client'
import { McpAuthError } from '@nessie/mcp-client'
import { endTicketWorkForTrigger } from '@nessie/team-admin'
import { enqueueQueueJob, TeamScopeError } from '@nessie/db'
import { assertOriginalMcpCredentialUse, captureOriginalMcpCredentialUse, freshTeamAuthority,
  type OriginalMcpCredentialUse, type OriginalMcpCredentialUseProjection,
  type MessageEnvelopePublisher } from '@nessie/runtime'
import { z } from 'zod'
import { resolveCredentialRef } from './mcp-credentials.js'
import { assertMcpCredentialUseInTransaction as assertTransactionUse } from './mcp-credential-use-transaction.js'
import { captureAppRecoveryOffer, persistAppRecoveryOffer, publishAppRecoveryOffer } from './apps/app-recovery-offer.js'

export const CONNECTOR_CREDENTIAL_REJECTED = 'connector_credential_rejected'

/** A 403 may deny one operation; provider prose and tool-content errors are not revocation proof. */
export const isRejectedMcpCredential = (error: unknown): boolean =>
  error instanceof McpAuthError && error.statusCode === 401

export type CredentialUse = OriginalMcpCredentialUse
const lockCredential = (tx: Prisma.TransactionClient, use: OriginalMcpCredentialUseProjection) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(
    ${`mcp-health:${use.instanceId}:${use.credentialRef}:${use.credentialEpoch}`}, 0))`

const withOriginalCredentialUse = async <T>(
  prisma: PrismaClient, receipt: CredentialUse,
  body: (tx: Prisma.TransactionClient, use: OriginalMcpCredentialUseProjection) => Promise<T>,
): Promise<T> => {
  const use = await assertOriginalMcpCredentialUse(receipt)
  const result = await prisma.$transaction(async (tx) => {
    await assertTransactionUse(tx, use)
    const value = await body(tx, use)
    await assertTransactionUse(tx, use)
    return value
  })
  await assertOriginalMcpCredentialUse(receipt)
  return result
}

/** Register an actual call, not every capability in a model's catalogue. */
export const recordTriggerMcpDependency = async (
  prisma: PrismaClient,
  receipt: CredentialUse,
): Promise<boolean> => withOriginalCredentialUse(prisma, receipt, async (tx, use) => {
  await lockCredential(tx, use)
  await assertTransactionUse(tx, use)
  if (use.triggerId) {
    await tx.agentTriggerMcpDependency.upsert({
      where: { triggerId_instanceId_credentialEpoch: {
        triggerId: use.triggerId, instanceId: use.instanceId, credentialEpoch: use.credentialEpoch,
      } },
      create: { triggerId: use.triggerId, instanceId: use.instanceId,
        credentialRef: use.credentialRef, useReceiptId: use.useReceiptId },
      update: {},
    })
    await assertTransactionUse(tx, use)
  }
  const failure = await tx.mcpCredentialFailure.findUnique({
    where: { instanceId_credentialRef_credentialEpoch: {
      instanceId: use.instanceId, credentialRef: use.credentialRef, credentialEpoch: use.credentialEpoch,
    } },
  })
  await assertTransactionUse(tx, use)
  return !failure
})

const pauseSchema = z.object({ triggerId: z.string().uuid(), healthRevision: z.number().int().positive(),
  reason: z.literal(CONNECTOR_CREDENTIAL_REJECTED), status: z.literal('needs_reauthorization') }).strict()

/** Fixed failure/card/teardown flow; only the actual original configured execution may pause itself. */
export const recordMcpCredentialFailure = async (
  prisma: PrismaClient,
  receipt: CredentialUse,
  options: { realtime?: MessageEnvelopePublisher } = {},
): Promise<void> => {
  const use = await assertOriginalMcpCredentialUse(receipt)
  const original = await freshTeamAuthority()
  const capture = await captureAppRecoveryOffer(receipt)
  const result = await prisma.$transaction(async (tx) => {
    await lockCredential(tx, use)
    await assertTransactionUse(tx, use)
    const preparedRows = use.triggerId && original.scope.authorityKind === 'job_claim'
      ? await tx.$queryRaw<Array<{ value: unknown }>>`
        SELECT security.prepare_original_mcp_trigger_pause(${use.useReceiptId}::uuid) AS value
      ` : null
    const pause = preparedRows ? pauseSchema.parse(preparedRows[0]?.value) : null
    if (pause && (preparedRows?.length !== 1 || pause.triggerId !== use.triggerId)) throw new TeamScopeError()
    await assertTransactionUse(tx, use)
    await tx.mcpCredentialFailure.upsert({
      where: { instanceId_credentialRef_credentialEpoch: {
        instanceId: use.instanceId, credentialRef: use.credentialRef, credentialEpoch: use.credentialEpoch,
      } },
      create: { instanceId: use.instanceId, credentialRef: use.credentialRef, useReceiptId: use.useReceiptId },
      update: {},
    })
    await assertTransactionUse(tx, use)
    const created = capture ? await persistAppRecoveryOffer(tx, use, capture) : null
    await assertTransactionUse(tx, use)
    if (!pause) return { terminal: false, created }
    await tx.agentTriggerMcpDependency.upsert({
      where: { triggerId_instanceId_credentialEpoch: {
        triggerId: pause.triggerId, instanceId: use.instanceId, credentialEpoch: use.credentialEpoch,
      } },
      create: { triggerId: pause.triggerId, instanceId: use.instanceId, credentialRef: use.credentialRef,
        useReceiptId: use.useReceiptId, pausedHealthRevision: pause.healthRevision },
      update: { pausedHealthRevision: pause.healthRevision, useReceiptId: use.useReceiptId },
    })
    await assertTransactionUse(tx, use)
    await endTicketWorkForTrigger(tx, { triggerId: pause.triggerId })
    await assertTransactionUse(tx, use)
    // Captured under the original live source. Delivery after terminal retirement
    // still requires the separate fixed rejection-notification handoff.
    await enqueueQueueJob(tx, { topic: 'trigger.health-alert', payload: pause,
      idempotencyKey: `trigger-health:${pause.triggerId}:${pause.healthRevision}` })
    await assertTransactionUse(tx, use)
    const finalRows = await tx.$queryRaw<Array<{ value: unknown }>>`
      SELECT security.pause_original_mcp_trigger(${use.useReceiptId}::uuid) AS value
    `
    const final = pauseSchema.parse(finalRows[0]?.value)
    if (finalRows.length !== 1 || JSON.stringify(final) !== JSON.stringify(pause)) throw new TeamScopeError()
    // No content operation, callback, provider effect or source refresh follows
    // the final pause. The DB's original backend/xid permit only seals this commit.
    return { terminal: true, created: null }
  })
  if (result.terminal) return
  await assertOriginalMcpCredentialUse(receipt)
  if (capture) await publishAppRecoveryOffer(capture, result.created, options.realtime)
}

/** Recovery cannot restart work while any of its other selected credentials is still rejected. */
export const areTriggerMcpCredentialsRecovered = async (
  prisma: PrismaClient,
  input: { triggerId: string; userId: string; organizationId: string },
): Promise<boolean> => {
  const original = await freshTeamAuthority()
  if (original.scope.principalKind !== 'user' || original.scope.principalId !== input.userId
    || original.scope.organizationId !== input.organizationId) throw new TeamScopeError()
  const dependencies = await prisma.agentTriggerMcpDependency.findMany({
    where: { triggerId: input.triggerId }, select: { instanceId: true, credentialEpoch: true,
      credentialRef: true, pausedHealthRevision: true },
  })
  await freshTeamAuthority()
  for (const dependency of dependencies) {
    const ref = await resolveCredentialRef(prisma, dependency.instanceId,
      { userId: input.userId, organizationId: input.organizationId })
    if (!ref || !dependency.credentialEpoch) return false
    const receipt = await captureOriginalMcpCredentialUse({ instanceId: dependency.instanceId,
      credentialRef: ref, triggerId: input.triggerId })
    const current = await assertOriginalMcpCredentialUse(receipt)
    if (dependency.pausedHealthRevision !== null && current.credentialEpoch === dependency.credentialEpoch) return false
    if (await prisma.mcpCredentialFailure.findUnique({
      where: { instanceId_credentialRef_credentialEpoch: {
        instanceId: current.instanceId, credentialRef: current.credentialRef, credentialEpoch: current.credentialEpoch,
      } },
    })) return false
    await assertOriginalMcpCredentialUse(receipt)
  }
  return true
}
