import { Prisma, type MemberRole, type PrismaClient } from '@prisma/client'

import { enqueueAutomaticMembershipProvisioning } from './automatic-membership/signin.js'
import { lockExternalOrganization } from './external-organization.js'
import { seedDefaultPolicies } from './policy-seed.js'
import { projectUoaRoles, type UoaRoleClaims } from './uoa-roles.js'
import { AUTH_LOCK_TRANSACTION_OPTIONS } from './user-session-lock.js'

// Local product-principal resolution for SSO logins. UOA principals are keyed
// only by the stable UOA subject (`User.uoaSub`). Generic OIDC providers keep
// their local email-based identity behaviour.

export type PrincipalIdentityInput = {
  avatarUrl?: string
  displayName?: string
  email: string
  uoaSub?: string
}

const initialDisplayName = (input: PrincipalIdentityInput): string =>
  input.displayName?.trim() || input.email

/**
 * Read-only principal lookup: by stable subject first (UOA path), then by
 * email. Used for pre-transaction reads (default-target discovery, bootstrap
 * corruption checks); the authoritative resolve/adopt/create decision happens
 * under the advisory locks in `ensureTeamPrincipal`.
 */
export const findExistingPrincipal = async (
  reader: Pick<PrismaClient, 'user'> | Prisma.TransactionClient,
  input: { email: string; uoaSub?: string },
): Promise<{ id: string } | null> => {
  if (input.uoaSub) {
    return reader.user.findUnique({
      where: { uoaSub: input.uoaSub },
      select: { id: true },
    })
  }
  return reader.user.findUnique({
    where: { email: input.email },
    select: { id: true },
  })
}

// Resolve-or-create the product principal. The UOA path never joins by email:
// UOA's stable subject is the only durable identity reference.
const resolvePrincipalUser = async (
  transaction: Prisma.TransactionClient,
  input: PrincipalIdentityInput,
): Promise<{ id: string }> => {
  if (!input.uoaSub) {
    // Generic (non-UOA) OIDC providers: email keying, unchanged.
    const existing = await transaction.user.findUnique({
      where: { email: input.email },
      select: { id: true },
    })
    return existing ?? transaction.user.create({
      data: {
        avatarUrl: input.avatarUrl,
        displayName: initialDisplayName(input),
        email: input.email,
      },
      select: { id: true },
    })
  }
  const bySubject = await transaction.user.findUnique({
    where: { uoaSub: input.uoaSub },
    select: { id: true },
  })
  if (bySubject) {
    return bySubject
  }
  return transaction.user.create({
    data: {
      uoaSub: input.uoaSub,
    },
    select: { id: true },
  })
}

// Ensure local membership rows exist for an unbound team. Bound UOA membership
// and roles are read from UOA at admission; this function only maintains the
// product-owned channel membership there.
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
  // Existing bound rows are legacy data only. Login never creates, refreshes,
  // or reactivates them; live admission reads the exact UOA organization/team.
  const organization = await prisma.organization.findUnique({
    where: { id: input.organizationId },
    select: { externalOrgId: true },
  })
  if (!organization?.externalOrgId) {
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
  }
  if (input.channelId) {
    await prisma.channelMember.upsert({
      where: { channelId_userId: { channelId: input.channelId, userId: input.userId } },
      update: {},
      create: { channelId: input.channelId, userId: input.userId },
    })
  }
  await projectUoaRoles(prisma, {
    claims: input.claims,
    organizationId: input.organizationId,
    projectId: input.projectId,
    teamId: input.teamId,
    userId: input.userId,
  })
}

/** Whether this principal is the first linked person in this UOA organization. */
export const isFirstOrganizationPrincipal = async (
  tx: Prisma.TransactionClient,
  organizationId: string,
): Promise<boolean> =>
  (await tx.organizationPrincipal.count({ where: { organizationId } })) === 0

// Read the user's org role after membership was ensured and UOA's claims were
// projected — the role the access token is scoped to. Exported for the
// account-bound recovery transaction in team-context.ts.
export const readOrgRole = async (
  prisma: Prisma.TransactionClient,
  organizationId: string,
  userId: string,
  uoaRole?: MemberRole | null,
): Promise<MemberRole> => {
  const organization = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { externalOrgId: true },
  })
  if (organization?.externalOrgId) {
    // The token's role is a presentation hint only; request admission replaces
    // it with UOA's live /org/me verdict before any product authorization.
    return uoaRole ?? 'member'
  }
  const member = await prisma.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId, userId } },
    select: { role: true },
  })
  return member?.role ?? 'member'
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
    /**
     * The UOA organisation id when `organizationId` is a per-UOA-org
     * Organization (the 1:1 model). Enables the first-org-materializer owner
     * rule and default-policy seeding under the external-org advisory lock.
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
  // Lock order: external-org first (when this is a per-UOA-org login — the
  // first-member decision below must serialize org-wide), then the stable
  // subject — the principal key — then the email. Always in this order, so
  // the set cannot deadlock: the adoption path resolves and claims rows
  // through the unique `email` column, and non-UOA logins keep email keying
  // entirely, so two different subjects racing one email address — or a UOA
  // login racing a generic OIDC login for the same address — must meet on a
  // common lock rather than on the read-then-create window.
  if (input.externalOrgId) {
    await lockExternalOrganization(transaction, input.externalOrgId)
  }
  if (input.uoaSub) {
    await advisoryLock(transaction, `nessie:uoa-principal-sub:${input.uoaSub}`)
  }
  await advisoryLock(transaction, `nessie:uoa-principal:${input.email}`)
  const user = await resolvePrincipalUser(transaction, input)
  const firstOrgPrincipal = input.externalOrgId
    ? await isFirstOrganizationPrincipal(transaction, input.organizationId)
    : false
  await transaction.organizationPrincipal.upsert({
    where: { organizationId_userId: { organizationId: input.organizationId, userId: user.id } },
    update: {},
    create: {
      organizationId: input.organizationId,
      userId: user.id,
      uoaSub: input.uoaSub ?? null,
    },
  })
  await ensureTeamMemberships(transaction, {
    userId: user.id,
    organizationId: input.organizationId,
    projectId: input.projectId,
    teamId: input.teamId,
    channelId: input.channelId,
    claims: input.claims,
    // A missing UOA role never grants local ownership by insertion order.
    orgRole: input.claims.orgRole ?? 'member',
    teamRole: input.teamRole,
  })
  if (firstOrgPrincipal) {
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
    orgRole: await readOrgRole(transaction, input.organizationId, user.id, input.claims.orgRole),
  }
}, AUTH_LOCK_TRANSACTION_OPTIONS)
