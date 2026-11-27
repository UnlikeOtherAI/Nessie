import { createHash } from 'node:crypto'
import { generatedOrganisationAddress } from './generated-organisation-address.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import type { UoaProvisionedTeam } from '@nessie/team-admin'
import { DEFAULT_TEAM_INTERFACE, parseTeamInterface, type TeamInterface } from '@nessie/schemas'

import { invalidateUoaLiveCaches } from '@nessie/runtime'

// The UOA team-roster seam lives in `@nessie/team-admin` so the
// personal assistant's `people_search` (worker) reads the same roster the
// Members page routes serve — the worker cannot import `api/src/services/*`.
// The routes keep importing it from here.
export {
  acceptTeamInvitation,
  declineTeamInvitation,
  checkUoaSlugAvailability,
  createUoaOrganisation,
  recoverUoaFamily,
  createUoaTeamTeam,
  createTeamInvitation,
  createTeamInvitations,
  addTeamMember,
  findTeamMemberCandidates,
  listTeamInvitations,
  listTeamMembers,
  removeTeamMember,
  resendTeamInvitation,
  resolveLocalUserIdsByUoaSub,
  resolveUoaOrgAddress,
  resolveUoaOrgHost,
  resolveUoaTeamAddress,
  resolveUoaTeamHost,
  resolveUoaRosterTeam,
  revokeTeamInvitation,
  reviewTeamInvitation,
  setTeamMemberActivation,
  updateTeamMemberRole,
  UoaInvitationOrgConflictError,
  UoaInvitationAlreadyAcceptedError,
  UoaRosterIdentityError,
  UoaRosterRejectedError,
  UoaRosterUnavailableError,
  withUoaRosterSubjectAssertion,
  type UoaProvisionedTeam,
  type UoaRosterDeps,
  type UoaRosterPrisma,
  type UoaRosterTeam,
  type TeamInvitationReview,
  type TeamMemberActivation,
  type UoaRosterListQuery,
  type UoaRosterPage,
} from '@nessie/team-admin'

// The organisation and the team are UOA-owned objects too, not just the
// people in them: a rename of either is relayed, never stored locally as an
// independent value. Same seam, same package, same reason the roster lives
// there.
export { renameUoaOrganization, renameUoaTeam, updateUoaTeamIdentity } from '@nessie/team-admin'

// The organisation-wide roster (every member, no team join) — distinct from
// `listTeamMembers` above, which is correctly team-scoped. An
// "Organization Members" surface must read these, never the team-scoped
// ones.
export {
  listMemberInvitationTargets,
  listOrganisationMemberInvitations,
  listOrganisationMembers,
  listOrganisationMemberTeamAccess,
  updateOrganisationMemberRole,
  transferOrganisationOwnership,
  withUoaOrgRosterSubjectAssertion,
} from '@nessie/team-admin'

/**
 * The idempotent-provisioning workflow that wraps `createUoaOrganisation` and
 * `createUoaTeamTeam` above: an advisory lock, an audit-log-as-ledger replay
 * check, and the transactional write. It lives beside the UOA-facing calls it
 * wraps rather than in the route file, because it is the mechanism that keeps
 * a double-submitted "create organisation" click from minting two.
 */

export type ProvisioningRequestMeta = {
  requestId: string
  ipAddress: string | null
  userAgent: string | null
}

/**
 * Serialize one person's provisioning attempts across every API replica.
 *
 * Transaction-scoped, matching `lockUserSessions` and the audit chain's own
 * lock. Two clicks a few milliseconds apart would otherwise both pass the
 * replay check below and create two organisations.
 */
export const lockUserProvisioning = async (
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<void> => {
  await tx.$executeRaw(Prisma.sql`
    SELECT pg_advisory_xact_lock(
      hashtextextended(${`nessie:org-provisioning:${userId}`}, 0)
    )
  `)
}

/**
 * The result of an earlier attempt carrying this idempotency key, if any.
 *
 * **The audit log is the ledger.** It already records who created what, it is
 * append-only and hash-chained, and using it means no second table mirroring
 * UOA's organisation ids — which is the whole point of this feature. Every
 * predicate but the JSON one is covered by an existing organisation-scoped
 * index (`audit_logs` carries several leading on `organization_id`), and the
 * 24-hour window bounds work-organisation replay. A family receipt also backs
 * its durable operation address, so it remains replayable after a rename.
 */
export const findPriorProvisioning = async (
  tx: Prisma.TransactionClient,
  input: {
    action: string
    teamInterface?: TeamInterface
    organizationId: string
    userId: string
    idempotencyKey: string
  },
): Promise<(UoaProvisionedTeam & { teamInterface: TeamInterface }) | null> => {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000)
  const prior = await tx.auditLog.findFirst({
    where: {
      organizationId: input.organizationId,
      action: input.action,
      actorId: input.userId,
      outcome: 'success',
      ...(input.teamInterface === 'family' ? {} : { createdAt: { gte: since } }),
      metadata: { path: ['idempotencyKey'], equals: input.idempotencyKey },
    },
    orderBy: { createdAt: 'desc' },
    select: { metadata: true },
  })
  const metadata = prior?.metadata as Record<string, unknown> | null | undefined
  const externalOrgId = typeof metadata?.externalOrgId === 'string' ? metadata.externalOrgId : null
  const externalTeamId = typeof metadata?.externalTeamId === 'string' ? metadata.externalTeamId : null
  return externalOrgId && externalTeamId
    ? { externalOrgId, externalTeamId, teamInterface: parseTeamInterface(metadata?.teamInterface) }
    : null
}

/**
 * A retry that reuses an earlier attempt's idempotency key but asks for a
 * different interface. It is a different intent, so it never replays the
 * earlier result and never creates a second organisation.
 */
export class ProvisioningKeyReusedError extends Error {
  constructor() {
    super('This idempotency key already created something else.')
    this.name = 'ProvisioningKeyReusedError'
  }
}

const FAMILY_INTENT = 'organization.family_creation_reserved'
const FAMILY_REFUSED = 'organization.family_creation_refused'
type FamilyIntent = {
  organizationId: string
  userId: string
  idempotencyKey: string
  name: string
  requestId: string
  action: string
}

const familyIntentWhere = (input: Pick<FamilyIntent, 'organizationId' | 'userId' | 'idempotencyKey'>) => ({
  organizationId: input.organizationId, actorId: input.userId, action: { in: [FAMILY_INTENT, FAMILY_REFUSED] },
  resourceType: 'provisioning_request', resourceId: input.idempotencyKey,
})

export const recordFamilyCreationRefusal = (
  prisma: PrismaClient, input: FamilyIntent, slug: string, addressTaken: boolean,
) =>
  prisma.$transaction(async tx => {
    await lockUserProvisioning(tx, input.userId)
    await writeAuditEntryInTransaction(tx, { organizationId: input.organizationId, actorId: input.userId,
      actorType: 'user', action: FAMILY_REFUSED, resourceType: 'provisioning_request', resourceId: input.idempotencyKey,
      outcome: 'denied', requestId: input.requestId,
      metadata: { slug, addressTaken, intent: createHash('sha256').update(input.name).digest('hex') } })
  })

/** Commit the operation address before the first external POST. Only that
 * request may create. A retry must recover the same provider operation. */
export const reserveFamilyCreation = async (
  prisma: PrismaClient, input: FamilyIntent,
): Promise<{ slug: string; retry: boolean }> => prisma.$transaction(async tx => {
  await lockUserProvisioning(tx, input.userId)
  const intent = createHash('sha256').update(input.name).digest('hex')
  const prior = await tx.auditLog.findFirst({ where: familyIntentWhere(input),
    orderBy: { createdAt: 'desc' }, select: { metadata: true, action: true } })
  let previousAddress: string | undefined
  if (prior) {
    const receipt = prior.metadata as Record<string, unknown>
    if (receipt.intent !== intent || typeof receipt.slug !== 'string') throw new ProvisioningKeyReusedError()
    if (prior.action === FAMILY_INTENT) return { slug: receipt.slug, retry: true }
    if (!receipt.addressTaken) previousAddress = receipt.slug
  } else {
    const completed = await findPriorProvisioning(tx, { ...input, teamInterface: 'family' })
    if (completed && completed.teamInterface !== 'family') throw new ProvisioningKeyReusedError()
  }
  const slug = previousAddress ?? generatedOrganisationAddress()
  await writeAuditEntryInTransaction(tx, { organizationId: input.organizationId,
    actorType: 'user', actorId: input.userId, action: FAMILY_INTENT, resourceType: 'provisioning_request',
    outcome: 'success', requestId: input.requestId, resourceId: input.idempotencyKey, metadata: { intent, slug } })
  return { slug, retry: false }
})

/**
 * Run one provisioning attempt exactly once per idempotency key.
 *
 * The UOA call happens INSIDE the interactive transaction, which is unusual
 * here and deliberate. Holding the per-user advisory lock across it is what
 * makes a double-submit impossible rather than merely unlikely, and the
 * alternative — a lock released before the call — leaves exactly the window
 * this exists to close. It is safe because the call is a single POST bounded by
 * the `/org/*` seam's own 10s timeout, well inside the transaction budget; the
 * long multi-step UOA exchanges that must stay outside transactions are a
 * different shape entirely.
 */
export const provisionOnce = async (
  prisma: PrismaClient,
  requestMeta: ProvisioningRequestMeta,
  input: {
    action: string
    organizationId: string
    userId: string
    idempotencyKey: string
    name: string
    slug?: string
    resourceType: string
    /**
     * The interface of the team being created, recorded on the ledger row so
     * the team is born with it where it is materialized
     * (`provisioned-team-interface.ts`). Absent is `work`.
     */
    teamInterface?: TeamInterface
    /** The creator's language, for the names of the team's starting set. */
    language?: string
  },
  create: () => Promise<UoaProvisionedTeam>,
): Promise<UoaProvisionedTeam> => prisma.$transaction(
  async (tx) => {
    await lockUserProvisioning(tx, input.userId)

    const teamInterface = input.teamInterface ?? DEFAULT_TEAM_INTERFACE
    const prior = await findPriorProvisioning(tx, input)
    if (prior) {
      if (prior.teamInterface !== teamInterface) throw new ProvisioningKeyReusedError()
      return { externalOrgId: prior.externalOrgId, externalTeamId: prior.externalTeamId }
    }

    if (input.resourceType === 'organization' && teamInterface === DEFAULT_TEAM_INTERFACE
      && await tx.auditLog.findFirst({ where: familyIntentWhere(input), select: { id: true } })) {
      throw new ProvisioningKeyReusedError()
    }
    const team = await create()

    // The caller's cached team directory predates what they just made.
    // The switch that normally follows re-primes it, but if that call fails
    // they would otherwise be told their own new team does not exist for
    // up to the cache TTL.
    invalidateUoaLiveCaches()

    await writeAuditEntryInTransaction(tx, {
      organizationId: input.organizationId,
      actorType: 'user',
      actorId: input.userId,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: team.externalOrgId,
      outcome: 'success',
      metadata: {
        idempotencyKey: input.idempotencyKey,
        name: input.name,
        slug: input.slug ?? null,
        externalOrgId: team.externalOrgId,
        externalTeamId: team.externalTeamId,
        // Only a team that is not `work` says so; an older row without it reads as `work`.
        ...(teamInterface === DEFAULT_TEAM_INTERFACE ? {} : { teamInterface }),
        ...(input.language ? { language: input.language } : {}),
      },
      ...requestMeta,
    })

    return team
  },
  { maxWait: 5_000, timeout: 25_000 },
)
