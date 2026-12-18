import type { TeamInterface } from '@nessie/schemas'
import { requireUoaRoleClaims } from './uoa-roles.js'
import type { MemberRole, Prisma, PrismaClient } from '@prisma/client'
import {
  applySupervisedInvitationsOnEntry,
  ensureSharedChannelRootInTransaction,
  type UoaRosterDeps,
} from '@nessie/team-admin'

import {
  lockExternalOrganization,
  materializeExternalOrganizationInTransaction,
} from './external-organization.js'
import {
  resolveExternalTeamSelection,
  type ExternalAuthTeam,
} from './identity-display.js'
import { seedDefaultPolicies } from './policy-seed.js'
import { AUTH_LOCK_TRANSACTION_OPTIONS, lockUserSessions } from './user-session-lock.js'
import {
  ensureTeamMemberships,
  ensureTeamPrincipal,
  findExistingPrincipal,
  readOrgRole,
  UoaSubjectConflictError,
} from './team-principal.js'
import {
  lockExternalTeam,
  materializeTeamTargetInTransaction,
  resolveDefaultTarget,
  resolveTeamTarget,
  TeamExternalBindingConflictError,
} from './team-target.js'
import {
  lockBootstrapInitialization,
  seedBootstrapRecordsInTransaction,
} from '../db/seed.js'
import { isUoaGuestTeamClaim, resolveGuestTeamContext, type GuestTeamContext } from './guest-team-context.js'

const CREATED_AT_ASC = { createdAt: 'asc' } as const

// Kept importable from here: uoa-team-switch.ts catches this exact class
// to map binding conflicts to its switch refusal.
export { TeamExternalBindingConflictError }

// The Nessie environment a UOA login resolves to: the per-UOA-org Organization
// (1:1 by `Organization.externalOrgId`), and a project+team representing the
// selected UOA team inside it. `orgRole` is the org membership role the
// access token is scoped to (RBAC is org-role driven). Logins with no
// team claim (generic OIDC, legacy) keep the shared-org behaviour.
export type TeamContext = {
  userId: string
  organizationId: string
  projectId: string
  teamId: string
  orgRole: MemberRole
}

export type TeamIdentityInput = {
  email: string
  // Only what the provider asserted; absent when it asserted no name. The
  // profile fields are transient and never written to UOA principal references.
  displayName?: string
  avatarUrl?: string
  /**
   * Account-bound recovery seam (paired with `existingUserId`): the exact
   * local organization the bearer's SOURCE session holds. With per-UOA-org
   * Organizations the recovery's TARGET org is resolved from the verified
   * team claim's org id (a cross-org switch is legitimate and lands in
   * the target org — which may be materialized by this very recovery); this
   * claim is only the fallback scope for a recovery whose team claim
   * carries no external org id. Never an ambient "oldest organization"
   * lookup.
   */
  expectedLocalOrganizationId?: string
  /**
   * Account-bound recovery seam: when set, this exact local principal is the
   * login's identity. The resolver never looks up, creates, or remaps a user
   * by email — it locks and reuses this row, and only materializes the target
   * team plus its memberships for this id. Used by the team-switch
   * reauthorization path, which has already proven the caller is this user.
   */
  existingUserId?: string
  /**
   * Account-bound recovery fence: conditionally claims the TARGET org's
   * Nessie ProductAccountLink row (creating it on first entry into that org,
   * exactly as first login does — see `claimUoaRecoveryAccountLink`).
   * Recovery runs ONE transaction with a stable lock order — the exact
   * external-org and external-team advisory locks, then this claim
   * (whose row lock is held to commit), then the target existing-or-create
   * branch and the principal memberships — so a refusal aborts before ANY
   * local write, organization and target materialization included. The
   * callback receives the resolved TARGET organization id, which for a
   * cross-org switch differs from the bearer's source org claim.
   */
  recoveryLinkClaim?: (
    transaction: Prisma.TransactionClient,
    targetOrganizationId: string,
  ) => Promise<void>
  team?: ExternalAuthTeam
  teamEntryInterface?: TeamInterface
  startingSetLanguage?: string
  startingSetFamilyName?: string
  // Stable UOA subject (`sub`). Present on the UOA provider path only —
  // principal resolution then keys on it (team-principal.ts); generic
  // OIDC providers omit it and keep email keying unchanged.
  uoaSub?: string
  /** The egress seam for the supervised-invitation check; production passes nothing. */
  supervisedInvitationDeps?: UoaRosterDeps
}

// The single account-bound recovery transaction. Stable lock order:
//   1. exact external-org advisory lock (per-UOA-org serialization), then the
//      exact external-team advisory lock (target serialization),
//   2. user-session lock + the TARGET organization resolve-or-create +
//      conditional account-link claim (the fence; its row lock is held to
//      commit),
//   3. target existing-or-create + the exact principal's memberships.
// The target org comes from the verified team claim's external org id —
// a cross-org switch recovery legitimately lands (and may first materialize)
// the target Organization; the bearer's `expectedLocalOrganizationId` is only
// the fallback scope when the claim carries no external org id. A fence
// refusal at step 2 rolls back before ANY local write — organization
// materialization included; every write below commits only while the claimed
// link row lock is still held, so no concurrent epoch advance can interleave
// after the claim. Identity is the bearer-proven user id — recovery never
// resolves, adopts, or creates a principal by email or subject claim.
const resolveRecoveryContext = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    recoveryLinkClaim?: (
      transaction: Prisma.TransactionClient,
      targetOrganizationId: string,
    ) => Promise<void>
    userId: string
    uoaSub?: string
    team?: ExternalAuthTeam
    externalTeamId?: string
  },
): Promise<TeamContext | null> => prisma.$transaction(async (tx) => {
  const externalOrgId = input.externalTeamId
    ? resolveExternalTeamSelection(input.team).organizationId
    : null
  if (input.externalTeamId) {
    if (externalOrgId) {
      await lockExternalOrganization(tx, externalOrgId)
    }
    await lockExternalTeam(tx, externalOrgId, input.externalTeamId)
  }
  await lockUserSessions(tx, input.userId)
  const existing = await tx.user.findUnique({
    where: { id: input.userId },
    select: { id: true, uoaSub: true },
  })
  if (!existing) {
    return null
  }
  if (externalOrgId && (!input.uoaSub || existing.uoaSub !== input.uoaSub)) {
    throw new UoaSubjectConflictError()
  }
  // The TARGET org: the per-UOA-org Organization for the claim's external org
  // id (materialized here on a first entry, under its advisory lock and
  // before the fence claim so a refusal rolls it back), else the bearer's
  // source-org claim for a legacy selection with no external org id.
  const organizationId = externalOrgId
    ? (await materializeExternalOrganizationInTransaction(tx, externalOrgId)).id
    : input.organizationId
  if (input.recoveryLinkClaim) {
    await input.recoveryLinkClaim(tx, organizationId)
  }
  const target = input.externalTeamId
    ? await materializeTeamTargetInTransaction(
        tx,
        organizationId,
        input.externalTeamId,
        input.team,
        input.uoaSub,
      )
    : await resolveDefaultTarget(tx, organizationId, existing.id)
  if (!target) {
    return null
  }
  // After the claim and the target, so a refused claim writes nothing. The
  // team's own channel root, with its shared #general and #random.
  await ensureSharedChannelRootInTransaction(tx, { organizationId, teamId: target.teamId })
  const roles = externalOrgId ? requireUoaRoleClaims(target.claims) : null
  await ensureTeamMemberships(tx, {
    userId: existing.id,
    organizationId,
    projectId: target.projectId,
    teamId: target.teamId,
    channelId: target.channelId,
    claims: target.claims,
    orgRole: roles?.orgRole ?? 'member',
    teamRole: target.teamRole,
  })
  if (externalOrgId) {
    await seedDefaultPolicies(tx, organizationId, existing.id)
  }
  return {
    userId: existing.id,
    organizationId,
    projectId: target.projectId,
    teamId: target.teamId,
    orgRole: roles?.orgRole ?? await readOrgRole(tx, organizationId, existing.id),
  }
}, AUTH_LOCK_TRANSACTION_OPTIONS)

const initializeSharedOrganization = async (
  prisma: PrismaClient,
  input: TeamIdentityInput & { email: string; existingUserId?: undefined },
): Promise<{
  sharedOrg: { id: string }
  user: { id: string } | null
} | null> => prisma.$transaction(async (transaction) => {
  await lockBootstrapInitialization(transaction)
  const [sharedOrg, user] = await Promise.all([
    transaction.organization.findFirst({
      where: { externalOrgId: null },
      orderBy: CREATED_AT_ASC,
      select: { id: true },
    }),
    findExistingPrincipal(transaction, { email: input.email, uoaSub: input.uoaSub }),
  ])
  if (sharedOrg) {
    return { sharedOrg, user }
  }
  if (user || (await transaction.user.count()) > 0) {
    return null
  }
  const seeded = await seedBootstrapRecordsInTransaction(transaction, {
    avatarUrl: input.avatarUrl,
    // The seed row needs a name; the address is the honest placeholder when the
    // provider asserted none. Local providers may update their owned profile
    // from the claims immediately afterwards.
    displayName: input.displayName ?? input.email,
    email: input.email,
  })
  return {
    sharedOrg: { id: seeded.organizationId },
    user: { id: seeded.user.id },
  }
}, AUTH_LOCK_TRANSACTION_OPTIONS)

/** Resolve stable exact UOA organization/team references from verified claims.
 * Recovery preserves the principal and account-link transaction; local-provider
 * logins use only the unbound local organization. UOA roles are never projected.
 */
export const resolveUoaTeamContext = async (
  prisma: PrismaClient,
  input: TeamIdentityInput,
): Promise<TeamContext | null> => {
  const context = await resolveTeamContextForIdentity(prisma, input)
  const selection = resolveExternalTeamSelection(input.team)
  // Before a session is issued in a UOA team: a person who accepted one of
  // its supervised invitations is marked now, so they never hold a session
  // there as an ordinary member (docs/standards/member-supervision.md).
  if (context && input.uoaSub && selection.teamId && selection.organizationId) {
    await applySupervisedInvitationsOnEntry(prisma, {
      organizationId: context.organizationId,
      teamId: context.teamId,
      userId: context.userId,
      uoaSub: input.uoaSub,
      uoaTeam: { externalOrgId: selection.organizationId, externalTeamId: selection.teamId },
    }, input.supervisedInvitationDeps)
  }
  return context
}

/**
 * Sign-in and team switch: a member's context, or a project guest's when the
 * verified token names the person a guest of the exact team they are entering
 * (docs/plans/2026-12-17-project-guests). Other callers use
 * `resolveUoaTeamContext`, which still refuses the guest role.
 */
export const resolveUoaSignInContext = async (
  prisma: PrismaClient,
  input: TeamIdentityInput,
): Promise<TeamContext | GuestTeamContext | null> => {
  const selection = resolveExternalTeamSelection(input.team)
  if (input.uoaSub && selection.organizationId && selection.teamId
    && isUoaGuestTeamClaim(input.team, selection.teamId)) {
    return resolveGuestTeamContext(prisma, {
      externalOrgId: selection.organizationId,
      externalTeamId: selection.teamId,
      uoaSub: input.uoaSub,
      ...(input.existingUserId ? { existingUserId: input.existingUserId } : {}),
      ...(input.recoveryLinkClaim ? { recoveryLinkClaim: input.recoveryLinkClaim } : {}),
    })
  }
  return resolveUoaTeamContext(prisma, input)
}

const resolveTeamContextForIdentity = async (
  prisma: PrismaClient,
  input: TeamIdentityInput,
): Promise<TeamContext | null> => {
  // Recovery: the target org comes from the verified team claim (falling
  // back to the bearer's exact local organization claim), never from an
  // ambient organization lookup — no shared-org probe, no bootstrap; the
  // single recovery transaction materializes org and target under the claimed
  // account-link row lock.
  if (input.existingUserId) {
    if (!input.expectedLocalOrganizationId) {
      return null
    }
    return resolveRecoveryContext(prisma, {
      organizationId: input.expectedLocalOrganizationId,
      recoveryLinkClaim: input.recoveryLinkClaim,
      userId: input.existingUserId,
      uoaSub: input.uoaSub,
      team: input.team,
      externalTeamId:
        resolveExternalTeamSelection(input.team).teamId ?? undefined,
    })
  }

  const email = input.email.trim().toLowerCase()
  const selection = resolveExternalTeamSelection(input.team)
  const externalTeamId = selection.teamId ?? undefined
  if ((input.uoaSub || externalTeamId || selection.organizationId)
    && (!input.uoaSub || !externalTeamId || !selection.organizationId)) throw new UoaSubjectConflictError()

  // A team selection carrying an external org id is structurally a UOA
  // login: the UOA organisation maps 1:1 to a local Organization. Everything
  // else (generic OIDC, legacy no-team logins) keeps the shared-org path
  // below byte-for-byte.
  if (externalTeamId && selection.organizationId) {
    if (!input.uoaSub) throw new UoaSubjectConflictError()
    const externalOrgId = selection.organizationId
    const resolved = await prisma.$transaction(async (tx) => {
      // Lock order: external-org, then external-team — the same order
      // the recovery transaction and the principal transaction use.
      await lockExternalOrganization(tx, externalOrgId)
      const organization =
        await materializeExternalOrganizationInTransaction(tx, externalOrgId)
      await lockExternalTeam(tx, externalOrgId, externalTeamId)
      const target = await materializeTeamTargetInTransaction(
        tx,
        organization.id,
        externalTeamId,
        input.team,
        input.uoaSub,
      )
      // The team's own channel root: shared #general and #random, seeded into
      // a root that has never held a channel.
      await ensureSharedChannelRootInTransaction(tx, { organizationId: organization.id, teamId: target.teamId })
      return { organizationId: organization.id, target }
    }, AUTH_LOCK_TRANSACTION_OPTIONS)

    const principal = await ensureTeamPrincipal(prisma, {
      avatarUrl: input.avatarUrl,
      channelId: resolved.target.channelId,
      claims: resolved.target.claims,
      teamEntryInterface: input.teamEntryInterface,
      startingSetLanguage: input.startingSetLanguage,
      startingSetFamilyName: input.startingSetFamilyName,
      displayName: input.displayName,
      email,
      externalOrgId,
      organizationId: resolved.organizationId,
      projectId: resolved.target.projectId,
      teamId: resolved.target.teamId,
      teamRole: resolved.target.teamRole,
      uoaSub: input.uoaSub,
    })

    return {
      userId: principal.id,
      organizationId: resolved.organizationId,
      projectId: resolved.target.projectId,
      teamId: resolved.target.teamId,
      orgRole: principal.orgRole,
    }
  }

  // 1. Ensure the shared org exists (bootstrap the first user), and get the
  // local principal by its local-provider email. UOA cannot enter this path.
  // The ambient fallback may only ever select an UNBOUND organisation. On a
  // deployment that also configures a generic OIDC provider, an oldest-first
  // lookup lands on a UOA-owned Organization and writes membership into it with
  // no relay and no subject assertion — a second identity path into a tenant
  // UOA is the authority for (2026-09-05 review, FO2-4).
  let sharedOrg = await prisma.organization.findFirst({
    where: { externalOrgId: null },
    orderBy: CREATED_AT_ASC,
    select: { id: true },
  })
  let user = await findExistingPrincipal(prisma, { email, uoaSub: input.uoaSub })

  if (!sharedOrg) {
    const initialized = await initializeSharedOrganization(prisma, {
      avatarUrl: input.avatarUrl,
      displayName: input.displayName,
      email,
      uoaSub: input.uoaSub,
      team: input.team,
    })
    if (!initialized) {
      // Users exist but no organization — a corrupt/misconfigured instance.
      return null
    }
    sharedOrg = initialized.sharedOrg
    user = initialized.user
  }

  if (!sharedOrg) {
    return null
  }
  const organizationId = sharedOrg.id

  // 2. Resolve the target environment (team team, or default team).
  const target = externalTeamId
    ? await resolveTeamTarget(prisma, organizationId, externalTeamId, input.team)
    : await resolveDefaultTarget(prisma, organizationId, user?.id)
  if (!target) {
    return null
  }

  // 3. Resolve one stable local principal after validating the target. The
  // advisory locks (subject + email) close same-principal callback races
  // across devices/replicas; a UOA email row bound to a different subject
  // fails closed here with UoaSubjectConflictError before any write.
  const principal = await ensureTeamPrincipal(prisma, {
    avatarUrl: input.avatarUrl,
    channelId: target.channelId,
    claims: target.claims,
    displayName: input.displayName,
    email,
    organizationId,
    projectId: target.projectId,
    teamId: target.teamId,
    teamRole: target.teamRole,
    uoaSub: input.uoaSub,
  })

  return {
    userId: principal.id,
    organizationId,
    projectId: target.projectId,
    teamId: target.teamId,
    orgRole: principal.orgRole,
  }
}
