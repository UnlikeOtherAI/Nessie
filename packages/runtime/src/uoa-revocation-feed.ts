import type { PrismaClient } from '@prisma/client'
import { SYSTEM_CURSOR_NAMESPACE } from '@nessie/db'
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

type RevocationFeedMeta = {
  reconciliationCursor?: string | null
  reconciliationStarted?: string | null
  checkpointCursor?: string | null
}

const feedCursorKey = (clientDomain: string) => ({
  namespace_scopeKey: {
    namespace: SYSTEM_CURSOR_NAMESPACE.UOA_REVOCATION_FEED,
    scopeKey: clientDomain,
  },
})

const parseFeedMeta = (raw: unknown): RevocationFeedMeta =>
  raw && typeof raw === 'object' ? (raw as RevocationFeedMeta) : {}

/** The high-water cursor is captured before rechecking so concurrent revocations remain in the feed. */
const beginReconciliation = async (
  prisma: PrismaClient, settings: UoaDelegatedIdentitySettings, deps: FeedDeps,
) => {
  const checkpoint = checkpointSchema.parse(await (deps.request ?? requestUoaOrganization)(
    settings, '/domain/revocations/checkpoint', {
    method: 'POST', includeConfigUrl: false, body: {},
  }))
  await prisma.systemCursor.update({
    where: feedCursorKey(settings.sourceDomain),
    data: {
      metadata: {
        reconciliationStarted: new Date().toISOString(),
        reconciliationCursor: null,
        checkpointCursor: checkpoint.next_cursor,
      },
    },
  })
  invalidateUoaLiveCaches()
}

const reconcileBatch = async (prisma: PrismaClient, settings: UoaDelegatedIdentitySettings, deps: FeedDeps) => {
  const state = await prisma.systemCursor.findUniqueOrThrow({
    where: feedCursorKey(settings.sourceDomain),
  })
  const meta = parseFeedMeta(state.metadata)
  const reconciliationStarted = meta.reconciliationStarted ? new Date(meta.reconciliationStarted) : null
  if (!reconciliationStarted || !meta.checkpointCursor) return
  const proofs = await prisma.uoaAssuranceCredential.findMany({ where: {
    clientDomain: settings.sourceDomain, revokedAt: null, createdAt: { lte: reconciliationStarted },
    // Agent connection grants are rechecked by UOA on every use, never as sign-in proofs.
    kind: 'session',
    ...(meta.reconciliationCursor ? { id: { gt: meta.reconciliationCursor } } : {}),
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
    await tx.systemCursor.update({
      where: feedCursorKey(settings.sourceDomain),
      data: proofs.length < 20
        ? {
            cursorText: meta.checkpointCursor,
            timestampValue: new Date(),
            metadata: { reconciliationStarted: null, reconciliationCursor: null, checkpointCursor: null },
          }
        : {
            metadata: {
              ...meta,
              reconciliationCursor: proofs.at(-1)!.id,
            },
          },
    })
  })
}

/** Bounded pull fallback. The worker's shared sweep lock serializes replicas. */
/** Resolves true when this pull recorded new events, so other processes can be told to drop held decisions. */
export const pullUoaRevocations = async (
  prisma: PrismaClient, settings: UoaDelegatedIdentitySettings, deps: FeedDeps = {},
): Promise<boolean> => {
  const state = await prisma.systemCursor.upsert({
    where: feedCursorKey(settings.sourceDomain),
    create: {
      namespace: SYSTEM_CURSOR_NAMESPACE.UOA_REVOCATION_FEED,
      scopeKey: settings.sourceDomain,
    },
    update: {},
  })
  const meta = parseFeedMeta(state.metadata)
  if (meta.reconciliationStarted) {
    await reconcileBatch(prisma, settings, deps)
    return false
  }
  try {
    const page = UoaRevocationFeedSchema.parse(await (deps.request ?? requestUoaOrganization)(settings, '/domain/revocations', {
      method: 'GET', includeConfigUrl: false,
      query: { limit: '100', ...(state.cursorText ? { cursor: state.cursorText } : {}) },
    }))
    await prisma.$transaction(async (tx) => {
      await recordUoaRevocations(tx, settings.sourceDomain, page.events)
      await tx.systemCursor.update({
        where: feedCursorKey(settings.sourceDomain),
        data: { cursorText: page.next_cursor, timestampValue: new Date() },
      })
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
