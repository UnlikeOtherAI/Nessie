import { Prisma, type PrismaClient } from '@prisma/client'
import {
  type BoardSourceFieldMapping,
  type BoardSourceStateMapping,
  type BoardSourceRecord,
  BoardSourceStateMappingsSchema,
  type TeamMemberRecord,
  type UoaSessionIdentity,
} from '@nessie/schemas'
import { isUoaDeploymentConfigured } from '@nessie/runtime'

import { mapBoardSource, sourceInclude } from './board-source-records.js'
import type { BoardSourceError } from './board-source-structure.js'
import {
  externalTenantKeyFor,
  type IdentityLinkProjection,
  reprojectIdentityLinks,
  tenantSourceProjectIds,
} from './board-source-identity.js'
import type { DomainBackendTeamPeopleDeps } from './domain-backend-team-people.js'
import { listAccessibleProjectIds } from './project-access.js'
import type { ProjectViewer } from './project-structure.js'
import { lockSourceMappings, managedStateMappingChanged } from './board-source-mapping-authority.js'
import { listOrganisationMembers, withUoaOrgRosterSubjectAssertion } from './uoa-org-members.js'
import { readAllUoaRosterPages } from './uoa-org-roster-pages.js'
import { UoaRosterIdentityError } from './uoa-org-roster.js'

type BoardSourceMappingRosterDeps = DomainBackendTeamPeopleDeps & {
  readOrganization?: (
    cursor?: string,
  ) => Promise<{
    items: TeamMemberRecord[]
    meta: { hasMore: boolean; nextCursor?: string | null }
  }>
}

export const putBoardSourceMappings = async (
  prisma: PrismaClient,
  projectId: string,
  sourceId: string,
  input: {
    stateMapping: BoardSourceStateMapping[]
    fieldMappings: BoardSourceFieldMapping[]
    identityLinks: {
      externalUserId: string
      externalDisplayName?: string | null
      userId?: string | null
      agentId?: string | null
    }[]
    actorUserId: string
    /** The admitted UOA identity for the org-scoped live target check. */
    uoaIdentity?: UoaSessionIdentity
    /**
     * Who is saving. An identity link is keyed by the provider tenant, not the
     * source, and re-projection reassigns tasks in every source of that tenant
     * across every project — so changing one is authorized against all of
     * them, never just the project in the URL.
     */
    viewer: ProjectViewer
  },
  rosterDeps: BoardSourceMappingRosterDeps = {},
): Promise<BoardSourceRecord | BoardSourceError> => {
  const source = await prisma.boardSource.findFirst({
    where: { id: sourceId, projectId },
    include: { connection: { select: { externalTenantId: true } } },
  })
  if (!source) return { error: 'SOURCE_NOT_FOUND' }
  const stateMapping = BoardSourceStateMappingsSchema.safeParse(input.stateMapping)
  if (!stateMapping.success) return { error: 'INVALID_STATE_MAPPING' }
  if (managedStateMappingChanged(source, stateMapping.data)) {
    return { error: 'SOURCE_MANAGED_COLUMN_REQUIRED' }
  }
  const tenant = {
    organizationId: source.organizationId,
    provider: source.provider,
    externalTenantKey: externalTenantKeyFor(source),
  }

  // The whole People table is submitted every save, so what a person actually
  // *decided* is the difference against what is stored. Rewriting every row
  // would stamp `manual` over links an email match made — losing the
  // distinction the table shows — and would create an empty "seen, unmapped"
  // row for every stranger, which is exactly the row that then blocks a future
  // match. Only changed rows are written, and only named ones are created.
  const stored = await prisma.boardSourceIdentityLink.findMany({
    where: {
      organizationId: tenant.organizationId,
      provider: tenant.provider,
      externalTenantKey: tenant.externalTenantKey,
    },
    select: { externalUserId: true, userId: true, agentId: true },
  })
  const storedByExternalUserId = new Map(stored.map((link) => [link.externalUserId, link]))
  const changed: IdentityLinkProjection[] = []
  for (const link of input.identityLinks) {
    const userId = link.userId ?? null
    const agentId = link.agentId ?? null
    const current = storedByExternalUserId.get(link.externalUserId)
    if (current ? current.userId === userId && current.agentId === agentId : !userId && !agentId) {
      continue
    }
    changed.push({
      externalUserId: link.externalUserId,
      displayName: link.externalDisplayName ?? null,
      email: null,
      userId,
      agentId,
    })
  }

  if (changed.length > 0) {
    // A task's assignee can read it, so mapping an upstream person to yourself
    // in project A would otherwise hand you that person's tickets in project B.
    // Every project that reads this tenant must be one the saver may change;
    // an organisation owner or admin reaches all of them.
    if (!input.viewer.isOrganizationAdmin) {
      const [tenantProjectIds, accessible] = await Promise.all([
        tenantSourceProjectIds(prisma, tenant),
        listAccessibleProjectIds(prisma, input.viewer),
      ])
      const reachable = new Set(accessible)
      if (tenantProjectIds.some((id) => !reachable.has(id))) {
        return { error: 'IDENTITY_MAPPING_FORBIDDEN' }
      }
    }
    if (!(await identityTargetsBelongToOrganization(
      prisma, tenant.organizationId, changed, input.uoaIdentity, rosterDeps,
    ))) {
      return { error: 'IDENTITY_TARGET_INVALID' }
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    const refusal = await lockSourceMappings(tx, source.id, stateMapping.data)
    if (refusal) return refusal
    for (const link of changed) {
      const data = {
        externalDisplayName: link.displayName,
        userId: link.userId,
        agentId: link.agentId,
        matchedBy: 'manual',
        createdByUserId: input.actorUserId,
      }
      await tx.boardSourceIdentityLink.upsert({
        where: {
          organizationId_provider_externalTenantKey_externalUserId: {
            organizationId: tenant.organizationId,
            provider: tenant.provider,
            externalTenantKey: tenant.externalTenantKey,
            externalUserId: link.externalUserId,
          },
        },
        create: {
          organizationId: tenant.organizationId,
          provider: tenant.provider,
          externalTenantKey: tenant.externalTenantKey,
          externalUserId: link.externalUserId,
          ...data,
        },
        update: data,
      })
    }
    return tx.boardSource.update({
      where: { id: sourceId },
      data: {
        stateMapping: stateMapping.data as unknown as Prisma.InputJsonValue,
        fieldMappings: input.fieldMappings as unknown as Prisma.InputJsonValue,
        // A mapping change is exactly what clears `UNMAPPED_STATE`, so the
        // source is re-run rather than left sitting in a state a person fixed.
        healthState: source.healthState === 'misconfigured' ? 'active' : source.healthState,
        healthReason: source.healthState === 'misconfigured' ? null : source.healthReason,
        nextRunAt: new Date(),
      },
      include: sourceInclude,
    })
  })
  if ('error' in updated) return updated
  // A mapping a person makes today is about work that already exists: without
  // this, every card already assigned to that provider user would keep showing
  // an unknown name until somebody upstream happened to touch it.
  await reprojectIdentityLinks(prisma, tenant, changed, rosterDeps)
  return mapBoardSource(updated)
}

/**
 * A mapping may only name somebody who is really here: an active member of the
 * source's organisation, or an agent of it. The ids arrive in the request body,
 * so without this a link could point tasks at a foreign or deactivated account.
 */
const identityTargetsBelongToOrganization = async (
  prisma: PrismaClient,
  organizationId: string,
  links: readonly IdentityLinkProjection[],
  uoaIdentity?: UoaSessionIdentity,
  rosterDeps: BoardSourceMappingRosterDeps = {},
): Promise<boolean> => {
  const userIds = [...new Set(links.flatMap((link) => (link.userId ? [link.userId] : [])))]
  const agentIds = [...new Set(links.flatMap((link) => (link.agentId ? [link.agentId] : [])))]
  const organization = await prisma.organization.findUnique({
    where: { id: organizationId }, select: { externalOrgId: true },
  })
  if (!organization) return false
  const validUsers = userIds.length === 0 ? [] : organization.externalOrgId
    ? await (async () => {
      const readOrganization = rosterDeps.readOrganization ?? (async (cursor?: string) => {
        const page = await listOrganisationMembers(organization.externalOrgId!, {
          limit: 100, status: 'ACTIVE', ...(cursor ? { cursor } : {}),
        }, withUoaOrgRosterSubjectAssertion(organization.externalOrgId!, uoaIdentity, rosterDeps))
        return { items: page.items, meta: page.meta }
      })
      const people = await readAllUoaRosterPages<TeamMemberRecord>(readOrganization)
      const activeSubjects = new Set(people.filter(({ status }) => status === 'ACTIVE').map(({ uoaSub }) => uoaSub))
      if (activeSubjects.size === 0) return []
      const principals = await prisma.organizationPrincipal.findMany({
        where: { organizationId, userId: { in: userIds }, uoaSub: { in: [...activeSubjects] } },
        select: { userId: true },
      })
      return [...new Set(principals.map(({ userId }) => userId))]
    })()
    : await (async () => {
      if (isUoaDeploymentConfigured()) {
        throw new UoaRosterIdentityError('A UOA deployment cannot validate mapping targets from local memberships.')
      }
      const localMembers = await prisma.organizationMember.findMany({
        where: { organizationId, userId: { in: userIds }, deactivatedAt: null },
        select: { userId: true },
      })
      return localMembers.map(({ userId }) => userId)
    })()
  const agents = agentIds.length === 0 ? 0 : await prisma.agent.count({
    where: { organizationId, id: { in: agentIds } },
  })
  return validUsers.length === userIds.length && agents === agentIds.length
}
