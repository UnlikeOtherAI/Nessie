import type { PrismaClient, TaskStatus } from '@prisma/client'
import {
  createDeepTestClient,
  type DeepTestClient,
  type DeepTestClientCallContext,
  type DeepTestIdentityService,
  type EncryptionKeyRing,
  type UoaDeepTestComplianceClient,
  type UoaOrgContractStatusResponse,
  type UoaSubjectAssertionIdentity,
} from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { LivePersonDisplayResolver } from '@nessie/team-admin'

import {
  mapUoaAgreement,
  mapUoaDocument,
  mapUoaIdentityCheck,
} from './deeptest-mapper.js'

export class DeepTestServiceError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'DeepTestServiceError'
  }
}

export type DeepTestServiceDeps = {
  prisma: PrismaClient
  encryptionKeyRing: EncryptionKeyRing
  personDisplays: LivePersonDisplayResolver
  uoaCompliance: UoaDeepTestComplianceClient | null
  deepTestIdentity: DeepTestIdentityService | null
  deepTestClient?: DeepTestClient | null
  /** What the caller may do with an ordinary project, by the product's own project rules. */
  projectAccess?: (projectId: string) => Promise<{ read: boolean; change: boolean }>
  /** Tells every open board of the team that a ticket changed. */
  announceTicket?: (taskId: string, status: TaskStatus) => Promise<void>
  /**
   * Resolves the set of active, non-guest UOA subjects currently belonging to
   * the caller's selected team. Wired in production routes from the live UOA
   * roster so cross-team or foreign-org users can never be added to a security
   * project or targeted for contract signing.
   */
  resolveSelectedTeamSubjects?: (ctx: ResolvedDeepTestContext) => Promise<ReadonlySet<string>>
}

export type ResolvedDeepTestContext = {
  organizationId: string
  externalOrgId: string
  organizationName: string
  teamId: string
  externalTeamId: string
  userId: string
  viewerName: string
  uoaIdentity: UoaSubjectAssertionIdentity
  deepTestCall: DeepTestClientCallContext
}

export const resolveDeepTestContext = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
): Promise<ResolvedDeepTestContext> => {
  const teamId = actorContext.tenant.teamId ?? actorContext.actionContext.teamId
  if (!teamId) {
    throw new DeepTestServiceError(400, 'TEAM_CONTEXT_REQUIRED', 'Select a team before opening DeepTest.')
  }
  const organizationId = actorContext.tenant.organizationId
  const userId = actorContext.actor.actorId
  const [org, team, user] = await Promise.all([
    deps.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, name: true, externalOrgId: true },
    }),
    deps.prisma.team.findUnique({
      where: { id: teamId },
      select: { id: true, externalTeamId: true },
    }),
    deps.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, displayName: true, email: true, uoaSub: true },
    }),
  ])
  if (!org?.externalOrgId || !team?.externalTeamId) {
    throw new DeepTestServiceError(
      403,
      'DEEPTEST_UOA_REQUIRED',
      'DeepTest requires an organisation and team signed in with UnlikeOtherAI Authenticator.',
    )
  }
  const rawUoa = actorContext.actionContext.uoaIdentity
  if (!rawUoa || rawUoa.tokenVersion === null) {
    throw new DeepTestServiceError(
      403,
      'DEEPTEST_SIGN_IN_REQUIRED',
      'Sign in again with UnlikeOtherAI Authenticator to use DeepTest.',
    )
  }
  return {
    organizationId,
    externalOrgId: org.externalOrgId,
    organizationName: org.name ?? '',
    teamId,
    externalTeamId: team.externalTeamId,
    userId,
    viewerName: user?.displayName?.trim() || user?.email || 'Member',
    uoaIdentity: {
      subject: rawUoa.subject,
      tokenVersion: rawUoa.tokenVersion,
      organizationId: org.externalOrgId,
      teamId: team.externalTeamId,
      assuranceCredentialId: rawUoa.assuranceCredentialId,
    },
    deepTestCall: {
      identity: {
        subject: rawUoa.subject,
        tokenVersion: rawUoa.tokenVersion,
        assuranceCredentialId: rawUoa.assuranceCredentialId,
      },
      team: { externalOrgId: org.externalOrgId, externalTeamId: team.externalTeamId },
      requestId,
    },
  }
}

export const requireDeepTestCompliance = (deps: DeepTestServiceDeps): UoaDeepTestComplianceClient => {
  if (!deps.uoaCompliance) {
    throw new DeepTestServiceError(
      503,
      'DEEPTEST_UOA_NOT_CONFIGURED',
      'UnlikeOtherAI Authenticator KYC and contract service is not configured on this server.',
    )
  }
  return deps.uoaCompliance
}

export const requireDeepTestClient = (deps: DeepTestServiceDeps): DeepTestClient => {
  if (deps.deepTestClient) return deps.deepTestClient
  if (!deps.deepTestIdentity) {
    throw new DeepTestServiceError(
      503,
      'DEEPTEST_SERVICE_NOT_CONFIGURED',
      'DeepTest analysis service is not configured on this server.',
    )
  }
  return createDeepTestClient(deps.deepTestIdentity)
}

export const optionalDeepTestClient = (deps: DeepTestServiceDeps): DeepTestClient | null =>
  deps.deepTestClient ?? (deps.deepTestIdentity ? createDeepTestClient(deps.deepTestIdentity) : null)

export const loadWaitingProjects = async (
  prisma: PrismaClient,
  ctx: Pick<ResolvedDeepTestContext, 'organizationId' | 'teamId' | 'userId'>,
) => {
  const memberships = await prisma.projectMember.findMany({
    where: {
      userId: ctx.userId,
      project: {
        organizationId: ctx.organizationId,
        teamId: ctx.teamId,
        isSecurityProject: true,
        deletedAt: null,
        archivedAt: null,
      },
    },
    include: {
      project: {
        select: {
          id: true,
          name: true,
          members: {
            where: { role: 'owner' },
            take: 1,
            include: { user: { select: { displayName: true, email: true } } },
          },
        },
      },
    },
    orderBy: { createdAt: 'desc' },
  })
  return memberships.map((item) => ({
    id: item.project.id,
    name: item.project.name,
    addedAt: item.createdAt.toISOString(),
    addedBy:
      item.project.members[0]?.user.displayName?.trim() ||
      item.project.members[0]?.user.email ||
      'A team member',
  }))
}

export const loadContractAndAccess = async (
  deps: DeepTestServiceDeps,
  ctx: ResolvedDeepTestContext,
): Promise<{ contract: UoaOrgContractStatusResponse; hasAccess: boolean }> => {
  const compliance = requireDeepTestCompliance(deps)
  const contract = await compliance.getOrgContract(ctx.uoaIdentity, ctx.externalOrgId)
  const hasAccess =
    contract.viewer_kyc.state === 'verified' && contract.agreement.state === 'signed'
  return { contract, hasAccess }
}

export const buildProjectMembersRoster = async (
  deps: DeepTestServiceDeps,
  ctx: ResolvedDeepTestContext,
  projects: Array<{
    id: string
    name: string
    members: Array<{
      userId: string
      user: { id: string; displayName: string | null; email: string | null; uoaSub: string | null }
    }>
  }>,
) => {
  const byUser = new Map<
    string,
    { id: string; name: string; uoaSub: string | null; projects: string[] }
  >()
  for (const project of projects) {
    for (const member of project.members) {
      const existing = byUser.get(member.userId)
      if (existing) {
        existing.projects.push(project.name)
      } else {
        byUser.set(member.userId, {
          id: member.user.id,
          name: member.user.displayName?.trim() || member.user.email || 'Member',
          uoaSub: member.user.uoaSub,
          projects: [project.name],
        })
      }
    }
  }
  const externalIds = [...byUser.values()]
    .map((entry) => entry.uoaSub)
    .filter((id): id is string => Boolean(id))
  const compliance = requireDeepTestCompliance(deps)
  const kycResp =
    externalIds.length > 0
      ? await compliance.getKycStatus(ctx.uoaIdentity, {
          orgId: ctx.externalOrgId,
          userIds: externalIds,
        })
      : { self: null, members: {} as Record<string, { state: string; verified_at: string | null }> }

  return [...byUser.values()].map((entry) => {
    const status = entry.uoaSub ? kycResp.members[entry.uoaSub] : undefined
    const state =
      status?.state === 'verified'
        ? ('verified' as const)
        : status?.state === 'checking'
          ? ('checking' as const)
          : status?.state === 'refused'
            ? ('refused' as const)
            : ('invited' as const)
    return {
      id: entry.id,
      name: entry.name,
      projects: entry.projects,
      state,
      ...(status?.verified_at ? { verifiedAt: status.verified_at } : {}),
    }
  })
}

export const getDeepTestAccess = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
) => {
  const ctx = await resolveDeepTestContext(deps, actorContext, requestId)
  const { contract } = await loadContractAndAccess(deps, ctx)
  const waiting =
    contract.viewer_kyc.state === 'verified' ? [] : await loadWaitingProjects(deps.prisma, ctx)
  return {
    access: {
      agreement: mapUoaAgreement(contract.agreement),
      identity: mapUoaIdentityCheck(contract.viewer_kyc, ctx.viewerName),
      organisation: contract.organisation_name || ctx.organizationName,
      viewerName: ctx.viewerName,
      waiting,
    },
    document: mapUoaDocument(contract.document),
    configured: {
      uoaCompliance: Boolean(deps.uoaCompliance),
      deepTestService: Boolean(deps.deepTestClient || deps.deepTestIdentity),
    },
  }
}

export const startDeepTestKyc = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
  returnUrl: string,
) => {
  const ctx = await resolveDeepTestContext(deps, actorContext, requestId)
  return requireDeepTestCompliance(deps).createKycSession(ctx.uoaIdentity, returnUrl)
}

export const refreshDeepTestKyc = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
) => {
  const ctx = await resolveDeepTestContext(deps, actorContext, requestId)
  await requireDeepTestCompliance(deps).refreshKycStatus(ctx.uoaIdentity)
  return getDeepTestAccess(deps, actorContext, requestId)
}

export const signDeepTestAgreement = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
  input: { role: string; version: string },
) => {
  const ctx = await resolveDeepTestContext(deps, actorContext, requestId)
  await requireDeepTestCompliance(deps).signOrgContract(ctx.uoaIdentity, ctx.externalOrgId, {
    signerRole: input.role,
    contractVersion: input.version,
  })
  return getDeepTestAccess(deps, actorContext, requestId)
}

/**
 * Verifies every requested colleague is an active, non-guest member of the
 * caller's selected team. Missing, foreign-org, other-team, or guest accounts
 * all receive the same 404 so cross-tenant user IDs cannot be probed.
 */
export const resolveVerifiedSelectedTeamUsers = async (
  deps: DeepTestServiceDeps,
  ctx: ResolvedDeepTestContext,
  userIds: readonly string[],
): Promise<Array<{ id: string; uoaSub: string }>> => {
  const uniqueIds = [...new Set(userIds)]
  if (uniqueIds.length === 0) return []
  const users = await Promise.all(
    uniqueIds.map((id) =>
      deps.prisma.user.findUnique({
        where: { id },
        select: { id: true, uoaSub: true },
      }),
    ),
  )
  const resolved: Array<{ id: string; uoaSub: string }> = []
  for (const user of users) {
    if (!user?.uoaSub) {
      throw new DeepTestServiceError(404, 'USER_NOT_FOUND', 'Colleague not found.')
    }
    resolved.push({ id: user.id, uoaSub: user.uoaSub })
  }
  const externalIds = resolved.filter((u) => u.id !== ctx.userId)
  if (externalIds.length === 0) return resolved

  if (deps.resolveSelectedTeamSubjects) {
    const allowedSubjects = await deps.resolveSelectedTeamSubjects(ctx)
    if (externalIds.some((u) => !allowedSubjects.has(u.uoaSub))) {
      throw new DeepTestServiceError(404, 'USER_NOT_FOUND', 'Colleague not found.')
    }
    return resolved
  }

  // Fallback when invoked directly against Prisma without a wired UOA roster seam.
  if (typeof deps.prisma.teamMember?.findMany === 'function') {
    const [memberships, guestSetups] = await Promise.all([
      deps.prisma.teamMember.findMany({
        where: {
          teamId: ctx.teamId,
          team: { project: { organizationId: ctx.organizationId } },
          userId: { in: externalIds.map((u) => u.id) },
        },
        select: { userId: true },
      }),
      typeof deps.prisma.guestSetup?.findMany === 'function'
        ? deps.prisma.guestSetup.findMany({
            where: { teamId: ctx.teamId, userId: { in: externalIds.map((u) => u.id) } },
            select: { userId: true },
          })
        : Promise.resolve([]),
    ])
    const memberSet = new Set(memberships.map((m) => m.userId))
    const guestSet = new Set(guestSetups.map((g) => g.userId))
    if (externalIds.some((u) => !memberSet.has(u.id) || guestSet.has(u.id))) {
      throw new DeepTestServiceError(404, 'USER_NOT_FOUND', 'Colleague not found.')
    }
  }
  return resolved
}

export const askDeepTestSigner = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
  targetUserId: string,
) => {
  const ctx = await resolveDeepTestContext(deps, actorContext, requestId)
  const [target] = await resolveVerifiedSelectedTeamUsers(deps, ctx, [targetUserId])
  if (!target) {
    throw new DeepTestServiceError(404, 'USER_NOT_FOUND', 'Colleague not found.')
  }
  await requireDeepTestCompliance(deps).askOrgContractSigner(
    ctx.uoaIdentity,
    ctx.externalOrgId,
    target.uoaSub,
  )
  return getDeepTestAccess(deps, actorContext, requestId)
}
