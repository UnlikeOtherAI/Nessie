import type { Prisma, PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { resolveGuestEntitlementDecision } from '@nessie/runtime'
import type { ExternalAuthTeam } from './identity-display.js'
import { requireUoaRoleClaims, resolveUoaRoleClaims } from './uoa-roles.js'
import { authorizeUoaRequest } from './uoa-request-authorization.js'
import type { UoaRosterDeps } from './uoa-org-roster.js'
import { UoaSessionAdmissionError } from './uoa-session-admission.js'
import { AUTH_LOCK_TRANSACTION_OPTIONS } from './user-session-lock.js'
import type { UoaTeamDirectory } from './uoa-team-directory.js'
import { syncTeamInviteAlerts } from './team-invite-alerts.js'

type UoaSessionContextPrisma = Pick<PrismaClient,
  'productAccountLink' | 'team' | 'organization' | 'organizationMember' | 'user'>

export type UoaLocalSessionContext = {
  organizationId: string
  projectId: string
  role: string
  teamId: string
  /** A project guest (docs/plans/2026-12-17-project-guests); issued only through `admitGuestSession`. */
  standing?: 'guest'
}

export class UoaLocalSessionBindingError extends Error {
  readonly definitive = true

  constructor(message: string) {
    super(message)
    this.name = 'UoaLocalSessionBindingError'
  }
}

const requireValidTokenVersion = (
  tokenVersion: number | null | undefined,
  message: string,
): number => {
  if (
    tokenVersion === null
    || tokenVersion === undefined
    || !Number.isSafeInteger(tokenVersion)
    || tokenVersion < 0
  ) {
    throw new UoaLocalSessionBindingError(message)
  }
  return tokenVersion
}

const requireTokenVersion = (identity: UoaSessionIdentity): number =>
  requireValidTokenVersion(
    identity.tokenVersion,
    'The UnlikeOtherAI session is missing its revocation epoch.',
  )

const FIRST_PARTY_UOA_AUTH_MODES = [
  'uoa_sso',
  'oauth_mcp',
  'local_mcp',
] as const

const loadBinding = async (
  prisma: UoaSessionContextPrisma,
  input: {
    identity: UoaSessionIdentity
    tokenVersions: number[]
    role: string
    userId: string
  },
): Promise<UoaLocalSessionContext & { linkId: string }> => {
  const team = await prisma.team.findFirst({
    where: {
      externalOrgId: input.identity.organizationId,
      externalTeamId: input.identity.teamId,
      project: {
        organization: {
          externalOrgId: input.identity.organizationId,
        },
      },
    },
    select: {
      id: true,
      projectId: true,
      project: {
        select: {
          id: true,
          organizationId: true,
        },
      },
    },
  })
  // A UOA session proves a team, not one of its canonical projects. Its legacy
  // project remains the strictly checked default until context switching names
  // a canonical project explicitly.
  const defaultProject = team?.project
  if (!team || !defaultProject) {
    throw new UoaLocalSessionBindingError(
      'The UnlikeOtherAI team is no longer available in Nessie.',
    )
  }

  const link = await prisma.productAccountLink.findUnique({
    where: {
      organizationId_userId_productSlug: {
        organizationId: defaultProject.organizationId,
        productSlug: 'nessie',
        userId: input.userId,
      },
    },
    select: {
      id: true,
      status: true,
      uoaSub: true,
      uoaTokenVersion: true,
    },
  })
  if (
    link?.status !== 'linked'
    || link.uoaSub !== input.identity.subject
    || link.uoaTokenVersion === null
    || !input.tokenVersions.includes(link.uoaTokenVersion)
  ) {
    throw new UoaLocalSessionBindingError(
      'The Nessie account link no longer matches this UnlikeOtherAI session.',
    )
  }

  return {
    linkId: link.id,
    organizationId: defaultProject.organizationId,
    projectId: defaultProject.id,
    role: input.role,
    teamId: team.id,
  }
}

/** Resolve the exact live local team for an immutable UOA session proof. */
export const resolveUoaLocalSessionContext = async (
  prisma: UoaSessionContextPrisma,
  input: { identity: UoaSessionIdentity; userId: string },
  deps: UoaRosterDeps = {},
  authorize: typeof authorizeUoaRequest = authorizeUoaRequest,
): Promise<UoaLocalSessionContext> => {
  const live = await authorize(input.identity.organizationId, input.identity, deps)
  if (live.status === 'unavailable') throw new UoaSessionAdmissionError('unavailable')
  if (live.status !== 'allowed' || !live.externalTeamIds?.includes(input.identity.teamId)) {
    return resolveUoaGuestSessionContext(prisma, input, deps)
  }
  const tokenVersion = requireTokenVersion(input.identity)
  const binding = await loadBinding(prisma, {
    ...input,
    tokenVersions: [tokenVersion],
    role: live.role,
  })
  return {
    organizationId: binding.organizationId,
    projectId: binding.projectId,
    role: binding.role,
    teamId: binding.teamId,
  }
}

/**
 * Not a member of the team the session proves: a project guest of it, or refused.
 * A missing local binding refuses as it always did for a non-member.
 */
const resolveUoaGuestSessionContext = async (
  prisma: UoaSessionContextPrisma,
  input: { identity: UoaSessionIdentity; userId: string },
  deps: UoaRosterDeps,
): Promise<UoaLocalSessionContext> => {
  let binding: UoaLocalSessionContext
  try {
    binding = await loadBinding(prisma, {
      ...input, tokenVersions: [requireTokenVersion(input.identity)], role: 'guest',
    })
  } catch (error) {
    if (error instanceof UoaLocalSessionBindingError) throw new UoaSessionAdmissionError('refused')
    throw error
  }
  const guest = await resolveGuestEntitlementDecision(prisma, {
    organizationId: binding.organizationId, userId: input.userId, uoaIdentity: input.identity,
  }, deps)
  if (guest.status === 'unavailable') throw new UoaSessionAdmissionError('unavailable')
  if (guest.status !== 'allowed' || guest.entitlements.teamId !== binding.teamId) {
    throw new UoaSessionAdmissionError('refused')
  }
  return {
    organizationId: binding.organizationId, projectId: binding.projectId, role: 'guest',
    teamId: binding.teamId, standing: 'guest',
  }
}

/**
 * Advance the product binding after verified rotation. Proof-bearing families
 * retain their exact original ID, selected scope and epoch. Legacy explicit
 * switches may rebind only without acquiring original authority.
 * First-party link last-seen metadata never invalidates another live family.
 */
export const advanceUoaLocalSessionBindingInTransaction = async (
  transaction: Prisma.TransactionClient,
  input: {
    nextIdentity: UoaSessionIdentity
    previousIdentity: UoaSessionIdentity
    userId: string
    team?: ExternalAuthTeam
    teamDirectory?: UoaTeamDirectory
  },
): Promise<UoaLocalSessionContext> => {
  const previousVersion = requireTokenVersion(input.previousIdentity)
  const nextVersion = requireTokenVersion(input.nextIdentity)
  if (
    input.nextIdentity.subject !== input.previousIdentity.subject
    || nextVersion < previousVersion
    || input.nextIdentity.assuranceCredentialId !== input.previousIdentity.assuranceCredentialId
    || (input.previousIdentity.assuranceCredentialId !== undefined && (nextVersion !== previousVersion
      || input.nextIdentity.organizationId !== input.previousIdentity.organizationId
      || input.nextIdentity.teamId !== input.previousIdentity.teamId))
  ) {
    throw new UoaLocalSessionBindingError(
      'UnlikeOtherAI returned a different session binding.',
    )
  }

  const { linkId, ...binding } = await loadBinding(
    transaction as unknown as UoaSessionContextPrisma,
    {
      identity: input.nextIdentity,
      role: requireUoaRoleClaims(resolveUoaRoleClaims(input.team, input.nextIdentity.teamId)).orgRole,
      tokenVersions: previousVersion === nextVersion
        ? [previousVersion]
        : [previousVersion, nextVersion],
      userId: input.userId,
    },
  )
  const context: UoaLocalSessionContext = binding
  const exactFirstPartyLinks = await transaction.productAccountLink.findMany({
    where: {
      organizationId: context.organizationId,
      product: {
        authMode: { in: [...FIRST_PARTY_UOA_AUTH_MODES] },
        pluginManifestRef: { startsWith: 'first-party/' },
      },
      status: 'linked',
      uoaSub: input.nextIdentity.subject,
      userId: input.userId,
    },
    select: {
      id: true,
      productSlug: true,
      uoaTokenVersion: true,
    },
  })
  if (
    !exactFirstPartyLinks.some(
      (link) => link.id === linkId && link.productSlug === 'nessie',
    )
    || exactFirstPartyLinks.some(
      (link) => link.uoaTokenVersion !== null
        && link.uoaTokenVersion > nextVersion,
    )
  ) {
    throw new UoaLocalSessionBindingError(
      'A first-party account link no longer matches this session epoch.',
    )
  }

  const now = new Date()
  for (const link of exactFirstPartyLinks) {
    const updated = await transaction.productAccountLink.updateMany({
      where: {
        id: link.id,
        organizationId: context.organizationId,
        status: 'linked',
        uoaSub: input.nextIdentity.subject,
        userId: input.userId,
        OR: [
          { uoaTokenVersion: null },
          { uoaTokenVersion: { lte: nextVersion } },
        ],
      },
      data: {
        activeOrgId: input.nextIdentity.organizationId,
        activeTeamId: input.nextIdentity.teamId,
        lastVerifiedAt: now,
        uoaTokenVersion: nextVersion,
      },
    })
    if (updated.count !== 1) {
      throw new UoaLocalSessionBindingError(
        'A first-party account link changed while refreshing the session.',
      )
    }
  }
  return context
}

/**
 * Reconcile product invitation alerts after the binding transaction commits.
 * No profile, roster or hierarchy directory is retained.
 */
export const syncUoaDirectoryAfterSessionCommit = async (
  prisma: PrismaClient,
  input: {
    nextIdentity: UoaSessionIdentity
    userId: string
    teamDirectory?: UoaTeamDirectory
  },
): Promise<void> => {
  if (!input.teamDirectory) return
  // An answer that did not state its invitations reconciles none of them:
  // `syncTeamInviteAlerts` deletes everything the list omits, so a structurally
  // partial `pending_invites` would empty this person's bell.
  const pendingInvites = input.teamDirectory.pendingInvites
  if (!pendingInvites) return
  try {
    const organization = await prisma.organization.findUnique({
      where: { externalOrgId: input.nextIdentity.organizationId },
      select: { id: true },
    })
    if (!organization) {
      console.warn('[uoa] team invitation alert sync skipped: local organization missing')
      return
    }
    await syncTeamInviteAlerts(prisma, {
      organizationId: organization.id,
      pendingInvites,
      userId: input.userId,
    })
  } catch (error) {
    console.warn('[uoa] team invitation alert sync failed after rotation', error)
  }
}

export const advanceUoaLocalSessionBinding = async (
  prisma: PrismaClient,
  input: Parameters<typeof advanceUoaLocalSessionBindingInTransaction>[1],
): Promise<UoaLocalSessionContext> => {
  const context = await prisma.$transaction(
    (transaction) => advanceUoaLocalSessionBindingInTransaction(transaction, input),
    AUTH_LOCK_TRANSACTION_OPTIONS,
  )
  await syncUoaDirectoryAfterSessionCommit(prisma, {
    nextIdentity: input.nextIdentity,
    userId: input.userId,
    teamDirectory: input.teamDirectory,
  })
  return context
}
