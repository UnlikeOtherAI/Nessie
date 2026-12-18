import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { replaceExecutorOwnerProofWithGrant } from '@nessie/executor-manage'
import { UoaSessionIdentitySchema } from '@nessie/schemas'
import { agentGrantDeps, issueAgentConnectionGrant, revokeAgentConnectionGrants,
  type AgentGrantDeps } from './mcp-agent/agent-connection-grant.js'
import type { RouteDeps } from '../routes/types.js'

/** The grant settings this API instance owns, with the executor routes' own UOA transport. */
export const executorOwnerGrantDeps = (deps: Pick<RouteDeps,
  'encryptionKeyRing' | 'uoaAssuranceResolver' | 'config' | 'executorAuthorityTransport'>): AgentGrantDeps => ({
  ...agentGrantDeps({ encryptionKeyRing: deps.encryptionKeyRing, uoaAssuranceResolver: deps.uoaAssuranceResolver,
    config: deps.config ?? {} }),
  ...(deps.executorAuthorityTransport ? { request: deps.executorAuthorityTransport } : {}),
})

const custodyIdOf = (identity: unknown): string | null => {
  const parsed = UoaSessionIdentitySchema.safeParse(identity)
  return parsed.success ? parsed.data.assuranceCredentialId ?? null : null
}

/**
 * A paired computer keeps its owner's authority by its own use, not by one sign-in's deadline
 * (docs/standards/uoa-session-assurance.md#computers-hold-their-own-grant). Right after the owner's
 * sign-in proof was captured on the computer (a code claim, an enrollment confirmation or a
 * Confirm), that live proof issues a UOA agent connection grant whose connection is the computer,
 * and the grant replaces the proof as the computer's owner identity. The worker renews it while
 * the computer's own signed heartbeat is recent and revokes it once the computer is revoked or
 * removed; UOA rechecks the person's token epoch, role and team membership on every use.
 *
 * If delegation is unavailable the computer keeps the sign-in's proof and its deadline.
 * The owner's next verified team session can retry the exchange for a recently active computer.
 * `replaces` names the owner identity the computer held before a Confirm; a grant there is revoked.
 */
export const attachExecutorOwnerGrant = async (
  prisma: PrismaClient, deps: AgentGrantDeps, executorId: string, options: { replaces?: unknown } = {},
): Promise<boolean> => {
  const previousGrant = custodyIdOf(options.replaces)
  try {
    const executor = await prisma.executor.findUnique({ where: { id: executorId },
      select: { pairingUoaIdentity: true, scopeKind: true, removedAt: true, status: true } })
    const identity = UoaSessionIdentitySchema.safeParse(executor?.pairingUoaIdentity)
    if (!executor || executor.scopeKind !== 'private' || executor.removedAt || executor.status === 'revoked'
      || !identity.success || !identity.data.assuranceCredentialId || identity.data.tokenVersion === null) return false
    const sessionCustodyId = identity.data.assuranceCredentialId
    const proof = await prisma.uoaAssuranceCredential.findUnique({ where: { id: sessionCustodyId },
      select: { kind: true, revokedAt: true, expiresAt: true } })
    // Only a live sign-in issues a grant; a computer that already holds one keeps it.
    if (proof?.kind !== 'session' || proof.revokedAt || proof.expiresAt.getTime() <= Date.now()) return false
    // A fresh request id for every issuance: UOA answers a repeated id with the grant it issued for it,
    // which a later Confirm from the same sign-in must not get back once that grant has ended.
    const issued = await issueAgentConnectionGrant(prisma, deps, { identity: identity.data,
      approvalId: `executor-owner:${executorId}:${randomUUID()}`, connectionId: executorId })
    if (!issued?.identity.assuranceCredentialId) return false
    const grantId = issued.identity.assuranceCredentialId
    const swapped = await prisma.$transaction((tx) => replaceExecutorOwnerProofWithGrant(tx, executorId,
      { sessionCustodyId, grant: issued.identity }))
    if (!swapped) await revokeAgentConnectionGrants(prisma, deps, [grantId])
    return swapped
  } catch (error) {
    console.warn('[executor-owner-grant] the computer keeps its sign-in proof; no grant was attached',
      { executorId, error: error instanceof Error ? error.name : 'unknown' })
    return false
  } finally {
    // A Confirm replaced the computer's spent owner identity; a grant there must end in UOA too.
    if (previousGrant) await prisma.executor.findUnique({ where: { id: executorId },
      select: { pairingUoaIdentity: true } })
      .then((current) => custodyIdOf(current?.pairingUoaIdentity) === previousGrant ? undefined
        : revokeAgentConnectionGrants(prisma, deps, [previousGrant]))
      .catch(() => undefined)
  }
}
