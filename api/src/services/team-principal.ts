import { Prisma, type MemberRole, type PrismaClient } from '@prisma/client'
import type { TeamInterface } from '@nessie/schemas'
import { applyTeamInterface, projectOrganizationWideMemberships, readTeamInterface } from '@nessie/team-admin'
import { ensureUoaPrincipalReference } from '@nessie/runtime'

import { enqueueAutomaticMembershipProvisioning } from './automatic-membership/signin.js'
import { lockExternalOrganization } from './external-organization.js'
import { seedDefaultPolicies } from './policy-seed.js'
import { syncLocalProviderProfile } from './local-provider-profile.js'
import { requireUoaRoleClaims, type UoaRoleClaims } from './uoa-roles.js'
import { AUTH_LOCK_TRANSACTION_OPTIONS } from './user-session-lock.js'

// Local principal resolution for SSO logins. UOA principals are keyed by the
// stable UOA subject (`User.uoaSub`). Email cannot adopt a local account.
// Generic providers may resolve only unbound email rows.

export class UoaSubjectConflictError extends Error {
  constructor() {
    super(
      'The identity or organization binding does not match this sign-in. '
      + 'An operator must resolve the conflict before this sign-in can continue.',
    )
    this.name = 'UoaSubjectConflictError'
  }
}

export type PrincipalIdentityInput = {
  avatarUrl?: string
  // What the provider asserted, if anything. A row created without one is named
  // by its email address until the provider supplies a name — Nessie does not
  // manufacture one (see `identity-display.ts`).
  displayName?: string
  email: string
  uoaSub?: string
}

// Local-provider accounts retain their provider profile. This never runs for UOA references.
const initialDisplayName = (input: PrincipalIdentityInput): string =>
  input.displayName?.trim() || input.email

/**
 * Read-only principal lookup: by stable subject first (UOA path), then by
 * email. Used for pre-transaction reads (default-target discovery, bootstrap
 * corruption checks); the authoritative resolve/create decision happens
 * under the advisory locks in `ensureTeamPrincipal`.
 */
export const findExistingPrincipal = async (
  reader: Pick<PrismaClient, 'user'> | Prisma.TransactionClient,
  input: { email: string; uoaSub?: string },
): Promise<{ id: string } | null> => {
  if (input.uoaSub) {
    const bySubject = await reader.user.findUnique({
      where: { uoaSub: input.uoaSub },
      select: { id: true },
    })
    return bySubject
  }
  const byEmail = await reader.user.findUnique({
    where: { email: input.email },
    select: { id: true, uoaSub: true },
  })
  if (!input.uoaSub && byEmail && byEmail.uoaSub !== null) {
    throw new UoaSubjectConflictError()
  }
  return byEmail ? { id: byEmail.id } : null
}

// A new UOA subject cannot claim any existing principal through email. Existing
// historical bindings must be reconciled by the reviewed migration, never login.
const resolvePrincipalUser = async (
  transaction: Prisma.TransactionClient,
  input: PrincipalIdentityInput,
): Promise<{ id: string }> => {
  if (!input.uoaSub) {
    // Recheck under the email lock: a UOA adoption may have completed since
    // the caller's early lookup. A direct provider cannot take that principal.
    const existing = await findExistingPrincipal(transaction, input)
    return existing ?? transaction.user.create({
      data: {
        avatarUrl: input.avatarUrl,
        displayName: initialDisplayName(input),
        email: input.email,
      },
      select: { id: true },
    })
  }
  return ensureUoaPrincipalReference(transaction, input.uoaSub)
}

// Local mode owns these memberships. A bound UOA sign-in retains only its
// stable principal reference; UOA owns the membership and role on every read.
// Exported for the account-bound recovery transaction in team-context.ts,
// which writes memberships for an already-proven principal inside its own
// locked transaction.
export const ensureTeamMemberships = async (
  prisma: Prisma.TransactionClient,
  input: {
    userId: string
    organizationId: string
    projectId: string
    teamId: string
    channelId: string | null
    claims: UoaRoleClaims
    orgRole: MemberRole
    teamRole: MemberRole
  },
): Promise<void> => {
  const organization = await prisma.organization.findUnique({
    where: { id: input.organizationId }, select: { externalOrgId: true },
  })
  if (!organization) throw new UoaSubjectConflictError()
  const bound = organization.externalOrgId !== null
  if (bound) {
    requireUoaRoleClaims(input.claims)
    return
  }
  await prisma.organizationMember.upsert({
    where: { organizationId_userId: { organizationId: input.organizationId, userId: input.userId } },
    update: {},
    create: { organizationId: input.organizationId, userId: input.userId, role: input.orgRole },
  })
  await prisma.projectMember.upsert({
    where: { projectId_userId: { projectId: input.projectId, userId: input.userId } },
    update: {},
    create: { projectId: input.projectId, userId: input.userId, role: input.teamRole },
  })
  await prisma.teamMember.upsert({
    where: { teamId_userId: { teamId: input.teamId, userId: input.userId } },
    update: {},
    create: { teamId: input.teamId, userId: input.userId, role: input.teamRole },
  })
  if (input.channelId) {
    await prisma.channelMember.upsert({
      where: { channelId_userId: { channelId: input.channelId, userId: input.userId } },
      update: {},
      create: { channelId: input.channelId, userId: input.userId },
    })
  }
  await projectOrganizationWideMemberships(prisma, {
    organizationId: input.organizationId,
    userId: input.userId,
  })
}

// Local-provider membership role only. Bound UOA callers use their verified roles.
export const readOrgRole = async (
  prisma: Prisma.TransactionClient,
  organizationId: string,
  userId: string,
): Promise<MemberRole> => {
  const member = await prisma.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId, userId } },
    select: { role: true },
  })
  if (!member?.role) throw new UoaSubjectConflictError()
  return member.role
}

const advisoryLock = (
  transaction: Prisma.TransactionClient,
  key: string,
): Prisma.PrismaPromise<unknown> => transaction.$queryRaw(Prisma.sql`
  SELECT 1
  FROM (
    SELECT pg_advisory_xact_lock(
      hashtextextended(${key}, 0)
    )
  ) AS acquired
`)

/**
 * UOA can complete the same principal's callback concurrently on multiple
 * devices. Serialize user creation and every membership write across replicas;
 * Prisma's upsert alone does not make concurrent create branches conflict-safe.
 */
export const ensureTeamPrincipal = async (
  prisma: PrismaClient,
  input: PrincipalIdentityInput & {
    channelId: string | null
    claims: UoaRoleClaims
    teamEntryInterface?: TeamInterface
    startingSetLanguage?: string
    startingSetFamilyName?: string
    /**
     * The UOA organisation id when `organizationId` is a per-UOA-org
     * Organization (the 1:1 model). Pins the verified binding under its advisory lock.
     * Absent on the legacy shared-org / generic-OIDC path, which keeps its
     * behaviour byte-for-byte.
     */
    externalOrgId?: string
    organizationId: string
    projectId: string
    teamId: string
    teamRole: MemberRole
  },
): Promise<{ id: string; orgRole: MemberRole }> => prisma.$transaction(async (transaction) => {
  // Serialize stable UOA references; only local principals need an email lock.
  if (input.externalOrgId) {
    await lockExternalOrganization(transaction, input.externalOrgId)
  }
  if (input.uoaSub) {
    await advisoryLock(transaction, `nessie:uoa-principal-sub:${input.uoaSub}`)
  }
  if (!input.uoaSub) await advisoryLock(transaction, `nessie:uoa-principal:${input.email}`)
  const organization = await transaction.organization.findUnique({
    where: { id: input.organizationId }, select: { externalOrgId: true },
  })
  if (!organization || (input.uoaSub
    ? !input.externalOrgId || organization.externalOrgId !== input.externalOrgId
    : organization.externalOrgId !== null)) throw new UoaSubjectConflictError()
  const verifiedRoles = input.uoaSub ? requireUoaRoleClaims(input.claims) : null
  const user = await resolvePrincipalUser(transaction, input)
  if (!input.uoaSub) await syncLocalProviderProfile(transaction, user.id, input)
  await ensureTeamMemberships(transaction, {
    userId: user.id,
    organizationId: input.organizationId,
    projectId: input.projectId,
    teamId: input.teamId,
    channelId: input.channelId,
    claims: input.claims,
    orgRole: verifiedRoles?.orgRole ?? 'member',
    teamRole: input.teamRole,
  })
  if (input.uoaSub && input.teamEntryInterface === 'family' && await readTeamInterface(transaction, input.teamId) !== 'family') {
    await applyTeamInterface(transaction, { teamId: input.teamId, teamInterface: 'family',
      updatedByUserId: user.id, language: input.startingSetLanguage, familyName: input.startingSetFamilyName })
  }
  if (input.uoaSub) {
    // A freshly materialized organization has no policy rules, and the engine
    // denies by default — seed the same defaults the bootstrap org gets, once,
    // attributed to the first member (idempotent; also self-healed at startup).
    await seedDefaultPolicies(transaction, input.organizationId, user.id)
  }
  // Automatic team access: the domain match happens HERE, with the address the
  // token just asserted, in memory — only rule ids travel onward. `queue_jobs`
  // rows are never purged, so an email in a payload would be a permanent local
  // copy of UOA identity data. Enqueued inside this transaction (the queue
  // helper needs only `$executeRaw`) so the job cannot exist without the
  // principal; sign-in never waits for it and never fails because of it.
  if (input.uoaSub) {
    await enqueueAutomaticMembershipProvisioning(transaction, {
      email: input.email,
      organizationId: input.organizationId,
      uoaSub: input.uoaSub,
    })
  }
  return {
    id: user.id,
    orgRole: verifiedRoles?.orgRole ?? await readOrgRole(transaction, input.organizationId, user.id),
  }
}, AUTH_LOCK_TRANSACTION_OPTIONS)
