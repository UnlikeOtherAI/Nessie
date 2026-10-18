import { consumeBoardSourceMutation } from './board-source-mutation-authority.js'
import { prepareTeamMembershipSnapshot, consumeTeamMembershipSnapshot } from './team-membership-snapshot.js'
import type { UoaRosterDeps } from './uoa-org-roster.js'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { canActorEditProjectBoards } from './resource-authority.js'
import { prepareBoardSourceAuthority, type PreparedBoardSourceAuthority } from './board-source-authority.js'
import { projectOwningTeamId } from '@nessie/db'
import { Prisma, type PrismaClient } from '@prisma/client'
import { boardSourcePollingIntervalMs, type ContainerDescription } from '@nessie/board-sources'
import {
  type BoardSourceDetailRecord,
  type BoardSourceFieldMapping,
  type BoardSourceStateMapping,
  type BoardSourceProvider,
  type BoardSourceRecord,
  BoardSourceStateMappingsSchema,
  type BoardSourceWriteMode,
  parseProjectId,
  parseLinearBoardConfig,
  parseUserId,
} from '@nessie/schemas'

import { seedStateMapping, seedFieldMappings } from './board-source-mapping-defaults.js'
export { seedStateMapping, seedFieldMappings } from './board-source-mapping-defaults.js'

import { parseFieldMappings, parseStateMapping } from './board-source-apply.js'
import {
  autoMatchIdentitiesByEmail,
  externalTenantKeyFor,
  type IdentityLinkProjection,
  reprojectIdentityLinks,
  tenantSourceProjectIds,
} from './board-source-identity.js'
import { listAccessibleProjectIds, type ProjectViewer } from './project-structure.js'
import { lockSourceMappings, managedStateMappingChanged } from './board-source-mapping-authority.js'

/**
 * Board sources as the API manages them: attach, describe, map, pause, remove.
 *
 * Kept out of the route module because the personal assistant does not manage
 * sources today but the write-back path and the worker both need the mapping
 * reads, and a second copy of "what does this source's mapping say" is exactly
 * the fork Rule zero names.
 */

export type BoardSourceError =
  | { error: 'SOURCE_NOT_FOUND' | 'BOARD_NOT_FOUND' }
  | { error: 'CONNECTION_NOT_FOUND' }
  | { error: 'CONNECTION_NOT_OWNED' }
  | { error: 'CONTAINER_ALREADY_ATTACHED' }
  | { error: 'INVALID_STATE_MAPPING' }
  | { error: 'SOURCE_MANAGED_COLUMN_REQUIRED' }
  | { error: 'IDENTITY_MAPPING_FORBIDDEN' }
  | { error: 'IDENTITY_TARGET_INVALID' }
  | { error: 'CONNECTION_IN_USE'; detail: string }

export const isBoardSourceError = <T>(value: T | BoardSourceError): value is BoardSourceError =>
  typeof value === 'object' && value !== null && 'error' in value

const sourceInclude = {
  connection: {
    select: {
      ownerUserId: true,
      // Carried because it is the identity-mapping tenant for providers whose
      // tenant is the workspace rather than the container (Linear).
      externalTenantId: true,
      owner: { select: { displayName: true } },
    },
  },
  _count: { select: { links: true } },
} as const

type SourceRow = Prisma.BoardSourceGetPayload<{ include: typeof sourceInclude }>

const pollingMinutes = (provider: BoardSourceProvider): number | null => {
  const intervalMs = boardSourcePollingIntervalMs(provider)
  return intervalMs === null ? null : Math.round(intervalMs / 60_000)
}

type SourceRecordRow = Omit<SourceRow, 'connection'> & { connection: {
  ownerUserId: string; externalTenantId: string | null; owner?: { displayName: string | null } | null } }
export const mapBoardSource = (source: SourceRecordRow): BoardSourceRecord => ({
  id: source.id,
  boardId: source.boardId,
  projectId: parseProjectId(source.projectId),
  connectionId: source.connectionId,
  provider: source.provider,
  name: source.name,
  container: source.container as Record<string, unknown>,
  containerKey: source.containerKey,
  writeMode: source.writeMode,
  syncWindowDays: source.syncWindowDays,
  healthState: source.healthState,
  healthReason: source.healthReason,
  healthDetail: source.healthDetail,
  lastSyncCompletedAt: source.lastSyncCompletedAt?.toISOString() ?? null,
  lastSyncStartedAt: source.lastSyncStartedAt?.toISOString() ?? null,
  lastErrorCode: source.lastErrorCode,
  // The registration is the fact: a source holding a vendor webhook id is one
  // the provider is calling. Nothing here infers it from configuration, which
  // is how a deployment could believe it had live updates and be wrong.
  webhookActive: source.webhookExternalId !== null,
  pollingIntervalMinutes: pollingMinutes(source.provider),
  connectionOwnerUserId: parseUserId(source.connection.ownerUserId),
  connectionOwnerDisplayName: source.connection.owner?.displayName ?? null,
  itemCount: source._count.links,
  stateMapping: parseStateMapping(source.stateMapping),
  ...(parseLinearBoardConfig(source.linearBoardConfig) ? { managedBoards: true } : {}),
})

export const listBoardSources = async (
  prisma: PrismaClient,
  projectId: string,
  sourceIds?: readonly string[],
): Promise<BoardSourceRecord[]> => {
  const sources = await prisma.boardSource.findMany({
    where: {
      projectId,
      OR: [{ boardId: null }, { board: { archivedAt: null } }],
      ...(sourceIds ? { id: { in: [...sourceIds] } } : {}),
    },
    include: sourceInclude,
    orderBy: { createdAt: 'asc' },
  })
  return sources.map(mapBoardSource)
}

/**
 * One source with everything its mapping page needs: the stored mapping plus
 * the container as last described, so the tables have rows even before a sync.
 */
export const getBoardSourceDetail = async (
  prisma: PrismaClient,
  projectId: string,
  sourceId: string,
  description: ContainerDescription | null,
): Promise<BoardSourceDetailRecord | BoardSourceError> => {
  const source = await prisma.boardSource.findFirst({
    where: { id: sourceId, projectId },
    include: sourceInclude,
  })
  if (!source) return { error: 'SOURCE_NOT_FOUND' }

  const identityLinks = await prisma.boardSourceIdentityLink.findMany({
    where: {
      organizationId: source.organizationId,
      provider: source.provider,
      externalTenantKey: externalTenantKeyFor(source),
    },
    orderBy: { externalDisplayName: 'asc' },
  })

  return {
    ...mapBoardSource(source),
    fieldMappings: parseFieldMappings(source.fieldMappings),
    identityLinks: identityLinks.map((link) => ({
      id: link.id,
      externalUserId: link.externalUserId,
      externalDisplayName: link.externalDisplayName,
      userId: link.userId ? parseUserId(link.userId) : null,
      agentId: link.agentId ? (link.agentId as BoardSourceDetailRecord['identityLinks'][number]['agentId']) : null,
      matchedBy: link.matchedBy === 'email' ? 'email' : 'manual',
    })),
    states: (description?.states ?? []).map((state) => ({ id: state.id, name: state.name })),
    fields: (description?.fields ?? []).map((field) => ({
      key: field.key,
      label: field.label,
      type: field.type,
    })),
    members: (description?.members ?? []).map((member) => ({
      externalUserId: member.externalUserId,
      displayName: member.displayName,
      ...(member.email ? { email: member.email } : {}),
    })),
  }
}

/**
 * Attach a container to a project. Seeds the mapping from the adapter's own
 * description so the first sync is right without anybody configuring anything:
 * every state lands where the provider's own classification says, and `review`
 * starts empty because a state's *name* is not evidence of its meaning.
 */
export const createBoardSource = async (
  prisma: PrismaClient,
  input: {
    boardId?: string
    projectId: string
    organizationId: string
    connectionId: string
    provider: BoardSourceProvider
    container: Record<string, unknown>
    containerKey: string
    name: string
    createdByUserId: string
    description: ContainerDescription
    /** Definition ids created for this source's external fields, by field key. */
    actorContext?: AuthorizedActionContext
    sourceAuthority?: PreparedBoardSourceAuthority
    fieldTargets: Record<string, string>
  },
): Promise<BoardSourceRecord | BoardSourceError> => {
  const board = await prisma.board.findFirst({
    where: {
      projectId: input.projectId, organizationId: input.organizationId, archivedAt: null,
      ...(input.boardId ? { id: input.boardId } : { isDefault: true }),
    },
    select: { id: true },
  })
  if (!board) return { error: 'BOARD_NOT_FOUND' }
  const connection = await prisma.boardSourceConnection.findFirst({
    where: { id: input.connectionId, organizationId: input.organizationId },
    select: { id: true, selectedTeamId: true, ownerUserId: true, provider: true, externalTenantId: true },
  })
  if (!connection || connection.provider !== input.provider
    || !connection.selectedTeamId || connection.selectedTeamId !== await projectOwningTeamId(prisma, input.projectId)) {
    return { error: 'CONNECTION_NOT_FOUND' }
  }
  // A source runs on one person's delegated authority, so only that person may
  // point it at a project: attaching somebody else's connection would sync
  // under a credential its owner never aimed here.
  if (connection.ownerUserId !== input.createdByUserId) {
    return { error: 'CONNECTION_NOT_OWNED' }
  }

  const clash = await prisma.boardSource.count({
    where: {
      projectId: input.projectId,
      provider: input.provider,
      containerKey: input.containerKey,
    },
  })
  if (clash > 0) return { error: 'CONTAINER_ALREADY_ATTACHED' }

  const stateMapping = seedStateMapping(input.description)
  const fieldMappings = seedFieldMappings(input.description, input.fieldTargets)

  // The people the container already names, resolved before the source exists —
  // so a board that syncs a minute from now shows colleagues by their Nessie
  // identity rather than waiting for somebody to map them by hand. Ahead of the
  // create rather than after it, because a failure here must leave nothing
  // attached: a half-attached source answers the retry with
  // `CONTAINER_ALREADY_ATTACHED`.
  await autoMatchIdentitiesByEmail(
    prisma,
    {
      organizationId: input.organizationId,
      provider: input.provider,
      externalTenantKey: externalTenantKeyFor({
        provider: input.provider, connectionId: input.connectionId,
        container: input.container,
        connection: { externalTenantId: connection.externalTenantId },
      }),
    },
    input.description.members.map((member) => ({
      externalUserId: member.externalUserId,
      displayName: member.displayName,
      email: member.email ?? null,
    })),
  )

  const source = await prisma.$transaction(async tx => {
    await consumeBoardSourceMutation(tx, { organizationId: input.organizationId, projectId: input.projectId,
      connectionId: input.connectionId, actorUserId: input.createdByUserId, actorContext: input.actorContext,
      authority: input.sourceAuthority })
    return tx.boardSource.create({
    data: {
      boardId: board.id,
      projectId: input.projectId,
      organizationId: input.organizationId,
      connectionId: input.connectionId,
      provider: input.provider,
      name: input.name,
      container: input.container as Prisma.InputJsonValue,
      containerKey: input.containerKey,
      stateMapping: stateMapping as unknown as Prisma.InputJsonValue,
      fieldMappings: fieldMappings as unknown as Prisma.InputJsonValue,
      createdByUserId: input.createdByUserId,
      // Sync starts as soon as the sweep next runs.
      nextRunAt: new Date(),
      checkpoint: { phase: 'initial' },
    },
    include: sourceInclude,
  })
  })
  return mapBoardSource(source)
}

export const updateBoardSource = async (
  prisma: PrismaClient,
  projectId: string,
  sourceId: string,
  input: {
    name?: string
    writeMode?: BoardSourceWriteMode
    syncWindowDays?: number
    connectionId?: string
    actorUserId: string
    actorContext?: AuthorizedActionContext
    humanAuthority?: HumanAuthorityAdmission
  },
): Promise<BoardSourceRecord | BoardSourceError> => {
  const existing = await prisma.boardSource.findFirst({
    where: { id: sourceId, projectId },
    select: { id: true, organizationId: true, provider: true, projectId: true, connectionId: true },
  })
  if (!existing) return { error: 'SOURCE_NOT_FOUND' }

  if (input.connectionId) {
    const connection = await prisma.boardSourceConnection.findFirst({
      where: { id: input.connectionId, organizationId: existing.organizationId },
      select: { selectedTeamId: true, ownerUserId: true, provider: true },
    })
    if (!connection || connection.provider !== existing.provider
      || !connection.selectedTeamId || connection.selectedTeamId !== await projectOwningTeamId(prisma,
        existing.projectId)) {
      return { error: 'CONNECTION_NOT_FOUND' }
    }
    // The same rule as attaching: re-pointing a source is the "connect as me"
    // remedy, so the caller must be the new connection's owner.
    if (connection.ownerUserId !== input.actorUserId) return { error: 'CONNECTION_NOT_OWNED' }
  }

  const organization = await prisma.organization.findUniqueOrThrow({ where: { id: existing.organizationId },
    select: { externalOrgId: true } })
  const authority = organization.externalOrgId ? await prepareBoardSourceAuthority(prisma,
    input.connectionId ?? existing.connectionId, { humanAuthority: input.humanAuthority,
      organizationId: existing.organizationId, teamId: await projectOwningTeamId(prisma,
        projectId) ?? undefined }) : null
  const source = await prisma.$transaction(async tx => {
    await consumeBoardSourceMutation(tx, { organizationId: existing.organizationId, projectId,
      connectionId: input.connectionId ?? existing.connectionId, actorUserId: input.actorUserId,
      actorContext: input.actorContext, authority: authority ?? undefined })
    return tx.boardSource.update({
    where: { id: sourceId },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.writeMode !== undefined ? { writeMode: input.writeMode } : {}),
      ...(input.syncWindowDays !== undefined ? { syncWindowDays: input.syncWindowDays } : {}),
      ...(input.connectionId !== undefined
        ? {
            connectionId: input.connectionId,
            healthState: 'active' as const,
            healthReason: null,
            nextRunAt: new Date(),
          }
        : {}),
    },
    include: sourceInclude,
  })
  })
  return mapBoardSource(source)
}

/**
 * Remove a source. Its tasks stay in the project as ordinary tasks and simply
 * stop updating — deleting somebody's work because an integration was removed
 * would be the wrong answer to "I no longer want this connected".
 */
export const deleteBoardSource = async (
  prisma: PrismaClient,
  projectId: string,
  sourceId: string,
): Promise<{ ok: true } | BoardSourceError> => {
  const result = await prisma.boardSource.deleteMany({ where: { id: sourceId, projectId } })
  return result.count > 0 ? { ok: true } : { error: 'SOURCE_NOT_FOUND' }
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
    actorContext?: AuthorizedActionContext
    humanAuthority?: HumanAuthorityAdmission
    rosterTransport?: Pick<UoaRosterDeps, 'fetchImpl' | 'resolveHost'>
    /**
     * Who is saving. An identity link is keyed by the provider tenant, not the
     * source, and re-projection reassigns tasks in every source of that tenant
     * across every project — so changing one is authorized against all of
     * them, never just the project in the URL.
     */
    viewer: ProjectViewer
  },
): Promise<BoardSourceRecord | BoardSourceError> => {
  const source = await prisma.boardSource.findFirst({
    where: { id: sourceId, projectId },
    include: { connection: { select: { externalTenantId: true } } },
  })
  if (!source) return { error: 'SOURCE_NOT_FOUND' }
  const organization = await prisma.organization.findUniqueOrThrow({ where: { id: source.organizationId },
    select: { externalOrgId: true } })
  const authority = organization.externalOrgId ? await prepareBoardSourceAuthority(prisma, source.connectionId,
    { humanAuthority: input.humanAuthority, projectId }) : undefined
  const audience = authority ? await prepareTeamMembershipSnapshot(prisma, authority.actorContext,
    authority.humanAuthority.assuranceResolver, input.rosterTransport) : undefined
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
      displayName: authority ? null : link.externalDisplayName ?? null,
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
    if (!authority && !input.viewer.isOrganizationAdmin) {
      const [tenantProjectIds, accessible] = await Promise.all([
        tenantSourceProjectIds(prisma, tenant),
        listAccessibleProjectIds(prisma, input.viewer),
      ])
      const reachable = new Set(accessible)
      if (tenantProjectIds.some((id) => !reachable.has(id))) {
        return { error: 'IDENTITY_MAPPING_FORBIDDEN' }
      }
    }
    if (!authority && !(await identityTargetsBelongToOrganization(prisma, tenant.organizationId, changed))) {
      return { error: 'IDENTITY_TARGET_INVALID' }
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    await consumeBoardSourceMutation(tx, { organizationId: source.organizationId, projectId,
      connectionId: source.connectionId, actorUserId: input.actorUserId, actorContext: input.actorContext, authority })
    if (authority && audience) {
      const people = await consumeTeamMembershipSnapshot(tx, audience,
        { organizationId: source.organizationId, teamId: authority.epoch.teamId })
      const members = new Set(people.map(person => person.userId))
      if (changed.some(link => link.userId && !members.has(link.userId))) return { error: 'IDENTITY_TARGET_INVALID' as const }
      const agents = [...new Set(changed.flatMap(link => link.agentId ? [link.agentId] : []))]
      if (agents.length !== await tx.agent.count({ where: { id: { in: agents }, organizationId: source.organizationId,
        teamId: authority.epoch.teamId, deletedAt: null } })) return { error: 'IDENTITY_TARGET_INVALID' as const }
      for (const target of await tenantSourceProjectIds(prisma, tenant)) {
        if (!await canActorEditProjectBoards(tx, input.actorContext!, target)) {
          return { error: 'IDENTITY_MAPPING_FORBIDDEN' as const }
        }
      }
    }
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
    await reprojectIdentityLinks(prisma, tenant, changed, tx)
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
): Promise<boolean> => {
  const userIds = [...new Set(links.flatMap((link) => (link.userId ? [link.userId] : [])))]
  const agentIds = [...new Set(links.flatMap((link) => (link.agentId ? [link.agentId] : [])))]
  const [members, agents] = await Promise.all([
    userIds.length === 0
      ? Promise.resolve(0)
      : prisma.organizationMember.count({
        where: { organizationId, userId: { in: userIds }, deactivatedAt: null },
      }),
    agentIds.length === 0
      ? Promise.resolve(0)
      : prisma.agent.count({ where: { organizationId, id: { in: agentIds } } }),
  ])
  return members === userIds.length && agents === agentIds.length
}
