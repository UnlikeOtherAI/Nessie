import type { Prisma, PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import {
  consumePreparedLiveTeamPeople,
  listLiveTeamPeopleWithNames,
  prepareLiveTeamPeopleWithNames,
  PreparedLiveTeamPeopleError,
  type PreparedLiveTeamPeopleRead,
  type UoaRosterDeps,
} from '@nessie/team-admin'
import { rememberUoaTeamDirectory } from './uoa-directory-cache.js'
import type { ExternalAuthTeam } from './identity-display.js'
import {
  buildUoaAssertedTeams,
  projectUoaRoles,
  reconcileUoaAuthority,
  resolveUoaRoleClaims,
} from './uoa-roles.js'
import { AUTH_LOCK_TRANSACTION_OPTIONS } from './user-session-lock.js'
import type { UoaTeamDirectory } from './uoa-team-directory.js'
import { syncTeamInviteAlerts } from './team-invite-alerts.js'

type UoaSessionContextPrisma = Pick<PrismaClient,
  'organization' | 'organizationMember' | 'organizationPrincipal' | 'productAccountLink' | 'team' | 'teamMember'>

export type UoaLocalSessionContext = {
  organizationId: string
  projectId: string
  role: string | null
  teamId: string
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

const requireOrganizationId = async (
  prisma: UoaSessionContextPrisma,
  externalOrgId: string,
): Promise<string> => {
  const organization = await prisma.organization.findUnique({
    where: { externalOrgId },
    select: { id: true },
  })
  if (!organization) {
    throw new UoaLocalSessionBindingError(
      'The source UnlikeOtherAI organization is no longer available in Nessie.',
    )
  }
  return organization.id
}

const FIRST_PARTY_UOA_AUTH_MODES = [
  'uoa_sso',
  'oauth_mcp',
  'local_mcp',
] as const

const loadBinding = async (
  prisma: UoaSessionContextPrisma,
  input: {
    identity: UoaSessionIdentity
    previousIdentity?: UoaSessionIdentity
    tokenVersions: number[]
    userId: string
  },
  preparedRoster?: PreparedLiveTeamPeopleRead,
  readTeamPeople: typeof listLiveTeamPeopleWithNames = listLiveTeamPeopleWithNames,
  rosterDeps: UoaRosterDeps = {},
): Promise<UoaLocalSessionContext & { linkId: string }> => {
  const team = await prisma.team.findFirst({
    where: {
      externalOrgId: input.identity.organizationId,
      externalTeamId: input.identity.teamId,
      project: { organization: { externalOrgId: input.identity.organizationId } },
    },
    select: {
      id: true,
      projectId: true,
      project: {
        select: { id: true, organizationId: true },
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
  const livePeople = preparedRoster
    ? await consumePreparedRoster(prisma, preparedRoster, {
      organizationId: defaultProject.organizationId,
      teamId: team.id,
      userId: input.userId,
      uoaIdentity: input.identity,
      ...(input.previousIdentity ? {
        identityTransition: {
          from: input.previousIdentity,
          fromOrganizationId: await requireOrganizationId(prisma, input.previousIdentity.organizationId),
          to: input.identity,
        },
      } : {}),
    }, rosterDeps)
    : await readTeamPeople(prisma, {
      organizationId: defaultProject.organizationId,
      teamId: team.id,
      userId: input.userId,
      uoaIdentity: input.identity,
    }, rosterDeps)
  const person = livePeople.find((entry) => entry.userId === input.userId)
  if (!person) {
    throw new UoaLocalSessionBindingError(
      'UnlikeOtherAI no longer places this account in the team this session is bound to.',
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
    role: person.orgRole,
    teamId: team.id,
  }
}

const consumePreparedRoster = async (
  prisma: UoaSessionContextPrisma,
  receipt: PreparedLiveTeamPeopleRead,
  input: Parameters<typeof consumePreparedLiveTeamPeople>[2],
  deps: UoaRosterDeps,
) => {
  try {
    return await consumePreparedLiveTeamPeople(prisma, receipt, input, deps)
  } catch (error) {
    if (!(error instanceof PreparedLiveTeamPeopleError)
      || (error.code !== 'target_missing' && error.code !== 'binding_changed'
        && error.code !== 'identity_changed')) throw error
    throw new UoaLocalSessionBindingError(
      'The UnlikeOtherAI session roster no longer matches this account and team.',
    )
  }
}

export const prepareUoaLocalSessionBindingRoster = async (
  prisma: PrismaClient,
  input: {
    identity: UoaSessionIdentity
    previousIdentity: UoaSessionIdentity
    userId: string
  },
  deps: UoaRosterDeps = {},
): Promise<PreparedLiveTeamPeopleRead> => {
  const team = await prisma.team.findFirst({
    where: {
      externalOrgId: input.identity.organizationId,
      externalTeamId: input.identity.teamId,
      project: { organization: { externalOrgId: input.identity.organizationId } },
    },
    select: { id: true, project: { select: { organizationId: true } } },
  })
  if (!team?.project) {
    throw new UoaLocalSessionBindingError(
      'The UnlikeOtherAI team is no longer available in Nessie.',
    )
  }
  const fromOrganizationId = await requireOrganizationId(prisma, input.previousIdentity.organizationId)
  try {
    return await prepareLiveTeamPeopleWithNames(prisma, {
      organizationId: team.project.organizationId,
      teamId: team.id,
      userId: input.userId,
      uoaIdentity: input.identity,
      identityTransition: {
        from: input.previousIdentity,
        fromOrganizationId,
        to: input.identity,
      },
    }, deps)
  } catch (error) {
    if (!(error instanceof PreparedLiveTeamPeopleError)
      || (error.code !== 'target_missing' && error.code !== 'binding_changed'
        && error.code !== 'identity_changed')) throw error
    throw new UoaLocalSessionBindingError(
      'The refreshed UnlikeOtherAI session does not match this account and team.',
    )
  }
}

const requireMatchingRefreshIdentity = (
  previousIdentity: UoaSessionIdentity,
  nextIdentity: UoaSessionIdentity,
): void => {
  const previousVersion = requireTokenVersion(previousIdentity)
  const nextVersion = requireTokenVersion(nextIdentity)
  if (nextIdentity.subject !== previousIdentity.subject || nextVersion < previousVersion) {
    throw new UoaLocalSessionBindingError('UnlikeOtherAI returned a different session binding.')
  }
}

/** Resolve the exact live local team for an immutable UOA session proof. */
export const resolveUoaLocalSessionContext = async (
  prisma: UoaSessionContextPrisma,
  input: { identity: UoaSessionIdentity; userId: string },
  readTeamPeople: typeof listLiveTeamPeopleWithNames = listLiveTeamPeopleWithNames,
  rosterDeps: UoaRosterDeps = {},
): Promise<UoaLocalSessionContext> => {
  const tokenVersion = requireTokenVersion(input.identity)
  const binding = await loadBinding(prisma, {
    ...input,
    tokenVersions: [tokenVersion],
  }, undefined, readTeamPeople, rosterDeps)
  return {
    organizationId: binding.organizationId,
    projectId: binding.projectId,
    role: binding.role,
    teamId: binding.teamId,
  }
}

/**
 * Advance Nessie's stable account-link epoch onto the team UOA has just
 * proven for this session — the same immutable subject, an epoch that has not
 * regressed, and whatever org/team the successor carries.
 *
 * **Identity is the subject and the epoch; the team is not an identity
 * claim.** Those two checks are what prove the successor belongs to the same
 * person, and they stay strictly enforced. The team is deliberately
 * allowed to differ: UOA can commit a team change on its own side, and
 * with the silent switch in the product a drifted team is the ordinary
 * way a committed switch surfaces on the next refresh. Refusing it made a
 * *successful* switch look like a logout, and Nessie was the last product in
 * the estate still doing so. Substitution is not what a drift means, and would
 * still be caught: adopting re-derives the local binding from the successor's
 * own team through the exact `Team.externalOrgId`/`externalTeamId`
 * mapping below, which fails closed when the team does not resolve to a
 * local org/project/team this user is a member of.
 *
 * ProductAccountLink.activeOrgId / activeTeamId are only last-seen UI metadata
 * and cannot invalidate another live family for the same user in another team.
 */
export const advanceUoaLocalSessionBindingInTransaction = async (
  transaction: Prisma.TransactionClient,
  input: {
    nextIdentity: UoaSessionIdentity
    previousIdentity: UoaSessionIdentity
    userId: string
    team?: ExternalAuthTeam
    teamDirectory?: UoaTeamDirectory
    preparedBindingRoster: PreparedLiveTeamPeopleRead
  },
  rosterDeps: UoaRosterDeps = {},
): Promise<UoaLocalSessionContext> => {
  requireMatchingRefreshIdentity(input.previousIdentity, input.nextIdentity)
  const previousVersion = requireTokenVersion(input.previousIdentity)
  const nextVersion = requireTokenVersion(input.nextIdentity)

  const { linkId, ...binding } = await loadBinding(
    transaction,
    {
      identity: input.nextIdentity,
      previousIdentity: input.previousIdentity,
      tokenVersions: previousVersion === nextVersion
        ? [previousVersion]
        : [previousVersion, nextVersion],
      userId: input.userId,
    },
    input.preparedBindingRoster,
    undefined,
    rosterDeps,
  )
  // The refreshed access token carries the verified roles for its next request;
  // membership admission reads UOA directly and stores no role projection.
  await projectUoaRoles(transaction, {
    claims: resolveUoaRoleClaims(input.team, input.nextIdentity.teamId),
    organizationId: binding.organizationId,
    projectId: binding.projectId,
    teamId: binding.teamId,
    userId: input.userId,
  })
  // The verified rotation directory is the complete membership statement.
  // Reconciliation ends product standing policies for withdrawn access but
  // does not mutate cached membership rows into a second authority.
  if (input.teamDirectory) {
    const reconciled = await reconcileUoaAuthority(transaction, {
      asserted: buildUoaAssertedTeams({
        activeExternalOrgId: input.nextIdentity.organizationId,
        claimedTeamIds: input.team?.teamIds,
        entries: input.teamDirectory.entries,
      }),
      userId: input.userId,
    })
    if (reconciled.revokedTeamIds.includes(binding.teamId)) {
      throw new UoaLocalSessionBindingError(
        'UnlikeOtherAI no longer places this account in the team this session is bound to.',
      )
    }
  }
  const context: UoaLocalSessionContext = {
    ...binding,
    role: binding.role,
  }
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
 * Publish a verified rotation directory only after its binding transaction
 * commits. The cache is non-authoritative; the durable alert reconciliation is
 * best-effort and can retry at the next login or token rotation.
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
  rememberUoaTeamDirectory(input.userId, input.teamDirectory)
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
  input: Omit<Parameters<typeof advanceUoaLocalSessionBindingInTransaction>[1], 'preparedBindingRoster'>,
  rosterDeps: UoaRosterDeps = {},
): Promise<UoaLocalSessionContext> => {
  requireMatchingRefreshIdentity(input.previousIdentity, input.nextIdentity)
  const preparedBindingRoster = await prepareUoaLocalSessionBindingRoster(prisma, {
    identity: input.nextIdentity,
    previousIdentity: input.previousIdentity,
    userId: input.userId,
  }, rosterDeps)
  const context = await prisma.$transaction(
    (transaction) => advanceUoaLocalSessionBindingInTransaction(
      transaction,
      { ...input, preparedBindingRoster },
      rosterDeps,
    ),
    AUTH_LOCK_TRANSACTION_OPTIONS,
  )
  await syncUoaDirectoryAfterSessionCommit(prisma, {
    nextIdentity: input.nextIdentity,
    userId: input.userId,
    teamDirectory: input.teamDirectory,
  })
  return context
}
