import { T3ExecutionLegacyShellPreparationPayloadSchema, T3_EXECUTION_LEGACY_SHELL_PREPARATION_DOMAIN,
  T3_EXECUTION_LEGACY_SHELL_SLOT_DOMAIN, type T3ExecutionLegacyShellAdmission } from '@nessie/schemas/t3-session'
import type { T3NativeExecutionContext } from './native-execution-context.js'
import { executionBytesDigest, executionDigest, executionRefused, verifyExecutionReceipt }
  from './native-execution-crypto.js'
import type { T3CredentialDb } from './credential-store.js'
import { Prisma } from '@prisma/client'
import { requireT3EnvironmentSourceGrant } from './source-grant.js'
import { t3EnvironmentOwnerWhere } from '../environments/directory.js'

export const verifyT3LegacyShellEvidence = (context: T3NativeExecutionContext, raw: unknown) => {
  const receipt = verifyExecutionReceipt(context.issuer.publicKey, context.issuer.keyId,
    T3_EXECUTION_LEGACY_SHELL_PREPARATION_DOMAIN, raw)
  const observed = T3ExecutionLegacyShellPreparationPayloadSchema.parse(JSON.parse(receipt.payload)), now = Date.now()
  const slot = executionDigest({ domain: T3_EXECUTION_LEGACY_SHELL_SLOT_DOMAIN, executorId: context.binding.executorId,
    sourceEvidenceDigest: context.binding.sourceEvidenceDigest, acceptedGraphNonce: context.graph.nonce }).slice(7)
  if (observed.slotId !== slot || executionDigest(observed.binding) !== executionDigest(context.binding)
    || executionDigest(observed.evidence.custody) !== executionDigest(context.graph.custody)
    || observed.acceptedGraphNonce !== context.graph.nonce || observed.issuedAtMs < context.graph.issuedAtMs
    || observed.issuedAtMs > now || observed.expiresAtMs <= now) return executionRefused()
  const expiresAtMs = Math.min(observed.expiresAtMs, observed.observation.observedAtMs + 5000,
    context.expiresAt.getTime(), ...context.source.admissions.map(scope => Date.parse(scope.sourceGrant.expiresAt)))
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= now) return executionRefused()
  return { observed, receipt, receiptDigest: executionBytesDigest(receipt.payload), expiresAtMs }
}

/** Maintenance of the owner's explicitly granted captured copy, including its
 * tombstones. This grants no transcript read, native alias or session control.
 * Resolve every indexed target; never filter a native list or invent a mapping. */
export const consumeT3LegacyShellTargets = async (tx: T3CredentialDb, context: T3NativeExecutionContext,
  evidence: ReturnType<typeof verifyT3LegacyShellEvidence>): Promise<number> => {
  const scope = context.source.admissions[0]
  if (context.source.admissions.length !== 1 || !scope || scope.purpose !== 'command'
    || scope.scope.kind !== 'environment') return executionRefused()
  const owner = await tx.executor.findFirst({ where: { id: context.request.executorId,
    ...await t3EnvironmentOwnerWhere(tx, context.source.actor) }, select: { id: true } })
  if (!owner) return executionRefused()
  const current = await requireT3EnvironmentSourceGrant(tx, context.source.actor, {
    executorId: scope.executorId, environmentId: scope.environmentId, scope: { kind: 'environment' },
  })
  for (const key of ['grantId', 'generation', 'selectionKey', 'physicalRootKey', 'captureGeneration'] as const) {
    if (current[key] !== scope.sourceGrant[key]) return executionRefused()
  }
  const targets = evidence.observed.observation.targets
  for (const target of targets) {
    // Pin each real mapping through signing; neither native IDs nor a previous
    // read may survive a concurrent target retarget/delete in this transaction.
    await tx.$queryRaw(Prisma.sql`SELECT thread_id FROM executor_t3_session_sources
      WHERE executor_id = ${context.request.executorId}::uuid
        AND environment_id = ${context.request.environmentId} AND thread_id = ${target.threadId} FOR SHARE`)
    const row = await tx.executorT3SessionSource.findUnique({ where: { executorId_environmentId_threadId: {
      executorId: context.request.executorId, environmentId: context.request.environmentId, threadId: target.threadId,
    } }, select: { projectRef: true, physicalRootKey: true, captureGeneration: true, sourceState: true,
      session: { select: { importGrantId: true } } } })
    if (!row || row.projectRef !== target.projectId || row.physicalRootKey !== context.binding.sourceRootKey
      || row.captureGeneration !== context.binding.sourceGeneration
      || !['active', 'archived', 'deleted'].includes(row.sourceState)
      || !row.session.importGrantId) return executionRefused()
  }
  return Math.min(current.expiresAt.getTime(), Date.parse(scope.sourceGrant.expiresAt))
}
export const matchesT3LegacyShellEvidence = (saved: T3ExecutionLegacyShellAdmission,
  evidence: ReturnType<typeof verifyT3LegacyShellEvidence>, issuerKeyId: string): boolean => {
  const { issuerKeyId: issuer, preparationReceiptDigest, ...value } = saved
  return issuer === issuerKeyId && preparationReceiptDigest === evidence.receiptDigest
    && saved.issuedAtMs >= evidence.observed.issuedAtMs && saved.issuedAtMs <= Date.now()
    && saved.expiresAtMs <= evidence.expiresAtMs
    && executionDigest({ ...value, nonce: evidence.observed.nonce, issuedAtMs: evidence.observed.issuedAtMs,
      expiresAtMs: evidence.observed.expiresAtMs }) === executionDigest(evidence.observed)
}
