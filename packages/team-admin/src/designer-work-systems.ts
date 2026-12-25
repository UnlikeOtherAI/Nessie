import type { PrismaClient } from '@prisma/client'
import {
  listProviderMethods,
  resolveBoardSourceAdapter,
} from '@nessie/board-sources'
import { canUserReadRunDerivedRecord } from '@nessie/runtime'
import { BoardSourceProviderSchema, type AuthorizedActionContext, type UoaSessionIdentity } from '@nessie/schemas'

import { boardTaskPoolWhere } from './board-placement.js'
import { listBoardSources } from './board-source-structure.js'
import { readExistingBoards } from './board-structure.js'
import { listProjectsForUser, type ProjectViewer } from './project-structure.js'

const PROJECT_LIMIT = 10
const BOARD_LIMIT = 6
const SOURCE_LIMIT = 12
const CONNECTION_LIMIT = 20
const RUN_GROUP_LIMIT = 100

export type DesignerWorkSystemsViewer = ProjectViewer & {
  sourceActor?: AuthorizedActionContext
  uoaIdentity: UoaSessionIdentity | undefined
}

/** Adapter declarations are capabilities, never a probe of account permissions. */
export const inspectBoardSourceProviderCapabilities = () => {
  const methods = listProviderMethods()
  return BoardSourceProviderSchema.options.map((provider) => {
    const registered = methods.find((entry) => entry.provider === provider)
    const adapter = registered ? resolveBoardSourceAdapter(provider) : null
    const interval = adapter?.incrementalPollingIntervalMs
    return {
      provider,
      registered: registered !== undefined,
      authMethods: registered?.methods ?? [],
      supportsImport: adapter !== null,
      supportsWriteback: adapter !== null,
      supportsLiveSearch: adapter !== null,
      supportsCommentWriteback: typeof adapter?.createComment === 'function',
      pollingIntervalMinutes: typeof interval === 'number' && Number.isFinite(interval) && interval > 0
        ? interval / 60_000 : null,
      // ensureWebhook can legitimately return null, including for an account
      // which cannot register subscriptions. A method is not delivery proof.
      webhookDelivery: 'unverified' as const,
    }
  })
}

const inspectConnections = async (prisma: PrismaClient, viewer: ProjectViewer) => {
  if (!viewer.teamId) return { ownConnections: [], connectionsTruncated: false }
  const connections = await prisma.boardSourceConnection.findMany({
    where: { organizationId: viewer.organizationId, ownerUserId: viewer.userId,
      selectedTeamId: viewer.teamId ?? null },
    select: { id: true, provider: true, status: true, authMethod: true, lastVerifiedAt: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: CONNECTION_LIMIT + 1,
  })
  return {
    ownConnections: connections.slice(0, CONNECTION_LIMIT).map((connection) => ({
      ...connection,
      lastVerifiedAt: connection.lastVerifiedAt?.toISOString() ?? null,
    })),
    connectionsTruncated: connections.length > CONNECTION_LIMIT,
  }
}

const countReadableBoardTickets = async (
  prisma: PrismaClient,
  viewer: DesignerWorkSystemsViewer,
  projectId: string,
  board: { id: string; isDefault: boolean },
  runAccess: Map<string, Promise<boolean>>,
) => {
  // Count by producing run so thousands of ordinary tickets cost one row,
  // while every run-derived count takes the same predicate as the board UI.
  const groups = await prisma.task.groupBy({
    by: ['runId'],
    where: {
      organizationId: viewer.organizationId,
      projectId,
      archivedAt: null,
      ...boardTaskPoolWhere(board),
    },
    _count: { _all: true },
    orderBy: { runId: 'asc' },
    take: RUN_GROUP_LIMIT + 1,
  })
  let count = 0
  for (const group of groups.slice(0, RUN_GROUP_LIMIT)) {
    if (group.runId !== null && !runAccess.has(group.runId)) {
      runAccess.set(group.runId, canUserReadRunDerivedRecord(prisma, {
        organizationId: viewer.organizationId,
        runId: group.runId,
        sourceActor: viewer.sourceActor,
        uoaIdentity: viewer.uoaIdentity,
        userId: viewer.userId,
      }))
    }
    if (group.runId === null || await runAccess.get(group.runId)) count += group._count._all
  }
  return {
    unarchivedTicketCount: count,
    ticketCountLimited: groups.length > RUN_GROUP_LIMIT,
  }
}

/**
 * The Designer's read-only inventory of internal work and native ticket
 * integrations. Callers supply their live viewer and consume a user disclosure
 * scope before returning this personal, entitlement-filtered inspection.
 * There are no provider calls, credential reads, probes, imports or lazy writes.
 */
export const inspectDesignerWorkSystems = async (
  prisma: PrismaClient,
  viewer: DesignerWorkSystemsViewer,
  options: { projectId?: string } = {},
) => {
  const entitled = await listProjectsForUser(prisma, viewer)
  const selected = options.projectId
    ? entitled.filter((project) => project.id === options.projectId)
    : entitled
  if (options.projectId && selected.length === 0) {
    throw new Error('Project not found or not accessible.')
  }
  const projects = []
  const runAccess = new Map<string, Promise<boolean>>()
  for (const project of selected.slice(0, PROJECT_LIMIT)) {
    const [boards, sources] = await Promise.all([
      readExistingBoards(prisma, project, false, BOARD_LIMIT + 1),
      listBoardSources(prisma, project.id),
    ])
    const inspectedBoards = []
    for (const board of boards.slice(0, BOARD_LIMIT)) {
      inspectedBoards.push({
        id: board.id,
        name: board.name,
        isDefault: board.isDefault,
        ...await countReadableBoardTickets(prisma, viewer, project.id, board, runAccess),
      })
    }
    projects.push({
      id: project.id,
      name: project.name,
      boards: inspectedBoards,
      sources: sources.slice(0, SOURCE_LIMIT).map((source) => ({
        id: source.id,
        boardId: source.boardId,
        provider: source.provider,
        name: source.name,
        writeMode: source.writeMode,
        healthState: source.healthState,
        healthReason: source.healthReason,
        lastSyncCompletedAt: source.lastSyncCompletedAt,
        // A stored registration says setup occurred, not that delivery works.
        webhookConfigured: source.webhookActive,
      })),
      boardsTruncated: boards.length > BOARD_LIMIT,
      sourcesTruncated: sources.length > SOURCE_LIMIT,
    })
  }
  return {
    projects,
    projectsTruncated: selected.length > PROJECT_LIMIT,
    ...await inspectConnections(prisma, viewer),
    providerCapabilities: inspectBoardSourceProviderCapabilities(),
  }
}

export type DesignerWorkSystemsInspection = Awaited<ReturnType<typeof inspectDesignerWorkSystems>>
