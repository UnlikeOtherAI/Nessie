import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { UoaRevocationFeedSchema } from '@nessie/schemas'
import { requestUoaOrganization, UoaOrgRequestRejectedError, UoaOrgRequestUnavailableError } from './uoa-org-request.js'
import type { UoaDelegatedIdentitySettings } from './uoa-delegated-identity.js'
import { recordUoaRevocations } from './uoa-revocation-receipts.js'
import { validateUoaAssurance } from './uoa-assurance-validation.js'
import { revokeCapturedUoaCredentials } from './uoa-revocation-credentials.js'
import { invalidateUoaLiveCaches } from './uoa-live-cache.js'

const checkpointSchema = z.object({ ok: z.literal(true), version: z.literal(1),
  next_cursor: z.string().min(1).max(4096) }).strict()
type FeedDeps = { request?: typeof requestUoaOrganization; validate?: typeof validateUoaAssurance }

/** The high-water cursor is captured before rechecking so concurrent revocations remain in the feed. */
const beginReconciliation = async (
  prisma: PrismaClient, settings: UoaDelegatedIdentitySettings, deps: FeedDeps,
) => {
  const checkpoint = checkpointSchema.parse(await (deps.request ?? requestUoaOrganization)(
    settings, '/domain/revocations/checkpoint', {
    method: 'POST', includeConfigUrl: false, body: {},
  }))
  await prisma.uoaRevocationFeedState.update({ where: { clientDomain: settings.sourceDomain },
    data: { reconciliationStarted: new Date(), reconciliationCursor: null, checkpointCursor: checkpoint.next_cursor } })
  invalidateUoaLiveCaches()
}

const reconcileBatch = async (prisma: PrismaClient, settings: UoaDelegatedIdentitySettings, deps: FeedDeps) => {
  const state = await prisma.uoaRevocationFeedState.findUniqueOrThrow({
    where: { clientDomain: settings.sourceDomain },
  })
  if (!state.reconciliationStarted || !state.checkpointCursor) return
  const proofs = await prisma.uoaAssuranceCredential.findMany({ where: {
    clientDomain: settings.sourceDomain, revokedAt: null, createdAt: { lte: state.reconciliationStarted },
    // Agent connection grants are rechecked by UOA on every use, never as sign-in proofs.
    kind: 'session',
    ...(state.reconciliationCursor ? { id: { gt: state.reconciliationCursor } } : {}),
  }, orderBy: { id: 'asc' }, take: 20 })
  const denied: string[] = []
  for (const proof of proofs) {
    const decision = proof.expiresAt.getTime() <= Date.now() ? { status: 'denied' as const }
      : await (deps.validate ?? validateUoaAssurance)(settings, { subject: proof.subject,
        organizationId: proof.organizationId, teamId: proof.teamId,
        tokenVersion: proof.tokenVersion, assuranceCredentialId: proof.id })
    if (decision.status === 'unavailable') throw new UoaOrgRequestUnavailableError('UOA_RECONCILIATION_UNAVAILABLE')
    if (decision.status === 'denied') denied.push(proof.id)
  }
  await prisma.$transaction(async (tx) => {
    await revokeCapturedUoaCredentials(tx, denied, new Date())
    await tx.uoaRevocationFeedState.update({ where: { clientDomain: settings.sourceDomain }, data: proofs.length < 20
      ? { cursor: state.checkpointCursor, reconciliationStarted: null, reconciliationCursor: null,
        checkpointCursor: null, lastSuccessAt: new Date() }
      : { reconciliationCursor: proofs.at(-1)!.id } })
  })
}

/** Bounded pull fallback. The worker's shared sweep lock serializes replicas. */
/** Resolves true when this pull recorded new events, so other processes can be told to drop held decisions. */
export const pullUoaRevocations = async (
  prisma: PrismaClient, settings: UoaDelegatedIdentitySettings, deps: FeedDeps = {},
): Promise<boolean> => {
  const state = await prisma.uoaRevocationFeedState.upsert({ where: { clientDomain: settings.sourceDomain },
    create: { clientDomain: settings.sourceDomain }, update: {} })
  if (state.reconciliationStarted) {
    await reconcileBatch(prisma, settings, deps)
    return false
  }
  try {
    const page = UoaRevocationFeedSchema.parse(await (deps.request ?? requestUoaOrganization)(settings, '/domain/revocations', {
      method: 'GET', includeConfigUrl: false,
      query: { limit: '100', ...(state.cursor ? { cursor: state.cursor } : {}) },
    }))
    await prisma.$transaction(async (tx) => {
      await recordUoaRevocations(tx, settings.sourceDomain, page.events)
      await tx.uoaRevocationFeedState.update({ where: { clientDomain: settings.sourceDomain },
        data: { cursor: page.next_cursor, lastSuccessAt: new Date() } })
    })
    if (page.events.length) invalidateUoaLiveCaches()
    return page.events.length > 0
  } catch (error) {
    if (error instanceof UoaOrgRequestRejectedError && error.statusCode === 409
      && error.upstreamCode === 'REVOCATION_CURSOR_EXPIRED') {
      await beginReconciliation(prisma, settings, deps)
      return false
    }
    throw error
  }
}
