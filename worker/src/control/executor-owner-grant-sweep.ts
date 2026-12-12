import { Prisma, type PrismaClient, type UoaAssuranceCredential } from '@prisma/client'
import { withSweepLock, type SweepLockPool } from '@nessie/db'
import {
  decryptWithKeyRing, loadUoaDelegatedIdentitySettings, renewUoaAgentGrant, revokeCapturedUoaCredentials,
  revokeUoaAgentGrant, toEncryptionKeyRing, UoaOrgRequestRejectedError,
  type EncryptionKeyRingInput, type UoaDelegatedIdentitySettings, type UoaOrgRequestDeps,
} from '@nessie/runtime'

/**
 * Keeps each paired computer's own UOA agent connection grant alive by that computer's use
 * (docs/standards/uoa-session-assurance.md#computers-hold-their-own-grant).
 *
 * - A computer whose own signed heartbeat (`lastSeenAt`) is recent has its grant renewed with
 *   `touch: true`, which slides UOA's idle deadline. Nothing else touches it: a computer left off
 *   for UOA's idle period loses its grant, and its owner confirms it once again.
 * - A renewal UOA refuses (a token-epoch bump, removal from the team or organisation, an
 *   organisation's maximum lifetime) revokes the grant locally with everything captured from it.
 * - A revoked or removed computer's grant is revoked locally and in UOA.
 *
 * Each computer is renewed once a day, in a slot derived from its id, so a redeploy cannot skip or
 * repeat the whole fleet and no state needs storing.
 */

export const EXECUTOR_OWNER_GRANT_SWEEP_INTERVAL_MS = 10 * 60_000
/** Renewal slots per day, one per sweep interval: each computer's grant is renewed once a day. */
const DAILY_SLOTS = (24 * 60 * 60_000) / EXECUTOR_OWNER_GRANT_SWEEP_INTERVAL_MS
/** How recent a computer's own heartbeat must be for its use to keep the grant alive. */
export const EXECUTOR_OWNER_GRANT_HEARTBEAT_WINDOW_MS = 24 * 60 * 60_000
const BATCH = 100

export type ExecutorOwnerGrantSweepDeps = {
  encryptionKeyRing: EncryptionKeyRingInput
  /** Null when this deployment has no UOA delegation settings: retirement stays local, nothing renews. */
  settings: Pick<UoaDelegatedIdentitySettings, 'authBaseUrl' | 'clientSecret' | 'configUrl' | 'sourceDomain'> | null
  /** The UOA request transport; tests inject a fake one. */
  request?: Omit<UoaOrgRequestDeps, 'subjectAssertion'>
  /** Slots per day; a test passes 1 so every computer is due. */
  slots?: number
  now?: Date
}

const handleOf = (deps: ExecutorOwnerGrantSweepDeps, row: UoaAssuranceCredential): string =>
  decryptWithKeyRing(toEncryptionKeyRing(deps.encryptionKeyRing), 'uoa.assurance',
    { ciphertext: row.ciphertext, iv: row.iv, authTag: row.authTag }).plaintext

const refused = (error: unknown) => error instanceof UoaOrgRequestRejectedError
  && error.statusCode < 500 && error.statusCode !== 408 && error.statusCode !== 429

/** Revoked or removed computers whose grant is still live locally. */
const retiredGrants = (prisma: PrismaClient) => prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
  SELECT c.id FROM executors e
  JOIN uoa_assurance_credentials c ON c.id::text = e.pairing_uoa_identity->>'assuranceCredentialId'
  WHERE (e.status = 'revoked' OR e.removed_at IS NOT NULL)
    AND c.kind = 'agent_grant' AND c.revoked_at IS NULL
  ORDER BY c.id LIMIT ${BATCH}`)

/** Live computers heard from inside the window whose daily slot is now. */
const dueGrants = (prisma: PrismaClient, slots: number, slot: number, windowSeconds: number) =>
  prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
  SELECT c.id FROM executors e
  JOIN uoa_assurance_credentials c ON c.id::text = e.pairing_uoa_identity->>'assuranceCredentialId'
  WHERE e.status <> 'revoked' AND e.removed_at IS NULL AND e.scope_kind = 'private'
    AND e.last_seen_at >= (now() AT TIME ZONE 'UTC') - ${windowSeconds}::int * interval '1 second'
    AND c.kind = 'agent_grant' AND c.revoked_at IS NULL AND c.expires_at > now()
    AND mod(hashtext(e.id::text)::bigint + 2147483648, ${slots}::bigint) = ${slot}::bigint
  ORDER BY e.id LIMIT ${BATCH}`)

export const sweepExecutorOwnerGrants = async (
  prisma: PrismaClient, deps: ExecutorOwnerGrantSweepDeps,
): Promise<{ retired: number; renewed: number; ended: number }> => {
  const now = deps.now ?? new Date()
  let retired = 0, renewed = 0, ended = 0
  for (const { id } of await retiredGrants(prisma)) {
    const row = await prisma.uoaAssuranceCredential.findUnique({ where: { id } })
    const revoked = await prisma.uoaAssuranceCredential.updateMany({ where: { id, revokedAt: null },
      data: { revokedAt: now } })
    retired += revoked.count
    if (!row?.agentGrantRequestId || !deps.settings) continue
    try {
      await revokeUoaAgentGrant(deps.settings, { handle: handleOf(deps, row), requestId: row.agentGrantRequestId },
        deps.request)
    } catch (error) {
      // Local custody is already revoked, so Nessie can no longer use it; UOA's idle clock ends it.
      console.warn('[worker.executor-owner-grants] UOA did not confirm a grant revocation',
        { custodyId: id, kind: error instanceof Error ? error.name : 'unknown' })
    }
  }
  if (!deps.settings) return { retired, renewed, ended }
  const slots = deps.slots ?? DAILY_SLOTS
  const slot = Math.floor(now.getTime() / EXECUTOR_OWNER_GRANT_SWEEP_INTERVAL_MS) % slots
  for (const { id } of await dueGrants(prisma, slots, slot, EXECUTOR_OWNER_GRANT_HEARTBEAT_WINDOW_MS / 1000)) {
    const row = await prisma.uoaAssuranceCredential.findUnique({ where: { id } })
    if (!row?.agentGrantRequestId || row.kind !== 'agent_grant' || row.revokedAt) continue
    try {
      const renewal = await renewUoaAgentGrant(deps.settings, { handle: handleOf(deps, row),
        requestId: row.agentGrantRequestId, touch: true }, deps.request)
      // UOA's answer is the authority; the cached deadline only ever moves forward.
      await prisma.uoaAssuranceCredential.updateMany({
        where: { id, revokedAt: null, expiresAt: { lt: renewal.expiresAt } },
        data: { expiresAt: renewal.expiresAt },
      })
      renewed += 1
    } catch (error) {
      if (!refused(error)) {
        console.warn('[worker.executor-owner-grants] renewal retry pending',
          { custodyId: id, kind: error instanceof Error ? error.name : 'unknown' })
        continue
      }
      // UOA ended the grant: end what was captured from it, as for a revoked sign-in.
      await prisma.$transaction((tx) => revokeCapturedUoaCredentials(tx, [id], new Date()))
      ended += 1
    }
  }
  return { retired, renewed, ended }
}

export const startExecutorOwnerGrantSweep = (deps: {
  prisma: PrismaClient; pool: SweepLockPool; abortSignal: AbortSignal; encryptionKeyRing: EncryptionKeyRingInput
}): (() => void) => {
  const settings = loadUoaDelegatedIdentitySettings()
  let running = false
  const tick = () => {
    if (deps.abortSignal.aborted || running) return
    running = true
    void withSweepLock(deps.pool, 'executor-owner-grants', () => sweepExecutorOwnerGrants(deps.prisma,
      { encryptionKeyRing: deps.encryptionKeyRing, settings }))
      .catch((error: unknown) => {
        // Do not log provider payloads or credential material.
        console.warn('[worker.executor-owner-grants] retry pending',
          { kind: error instanceof Error ? error.name : 'unknown' })
      })
      .finally(() => { running = false })
  }
  const timer = setInterval(tick, EXECUTOR_OWNER_GRANT_SWEEP_INTERVAL_MS)
  timer.unref()
  tick()
  return () => clearInterval(timer)
}
