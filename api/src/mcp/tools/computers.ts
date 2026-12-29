import { selectedTeamIdOf } from '@nessie/db'
import {
  listFolderSyncComputers, listOriginatingExecutorWorkspaceReviews,
  devMachineSettings, endExecutorConversationLease, getExecutorAccessView, getExecutorForUser, getExecutorSharing,
  listExecutorHostSessions, listExecutorIndex, listExecutorSessionCatalog, listExecutorsForProject,
  listVisibleExecutors, readDevMachines, readExecutorMonitor, readExecutorSessionTranscript, readExecutorSessionView,
  readFolderSyncStatus, readT3Computers, readT3SessionLists, renameExecutor, setT3SessionList, updateExecutorSharing,
} from '@nessie/executor-manage'
import {
  DevFeaturesSchema, DevMachineSettingsSchema, DevMachineSettingsUpdateSchema, DevMachinesResponseSchema,
  DevPauseBodySchema, ExecutorAgentAccessListQuerySchema, ExecutorAgentAccessRecordSchema,
  ExecutorAttentionSummarySchema,
  ExecutorConversationLeaseRecordSchema, ExecutorHostSessionListSchema, ExecutorLeaseEndResponseSchema,
  ExecutorLeaseListQuerySchema, ExecutorListQuerySchema, ExecutorMachineLeaseRecordSchema, ExecutorMonitorViewSchema,
  ExecutorRenameSchema, ExecutorSessionCatalogQuerySchema, ExecutorSessionCatalogSchema, ExecutorSessionSharesSchema,
  ExecutorSessionViewResponseSchema, ExecutorSharingUpdateSchema, ExecutorSharingViewSchema,
  ExecutorTranscriptCursorSchema,
  ExecutorTranscriptPageSchema, PaginationParamsSchema, T3ComputersSchema, T3SessionListsSchema,
  ExecutorSessionSourceFilterSchema, NativeSessionSourceSchema,
} from '@nessie/schemas'
import { isOtherCodingSessionsEnabled } from '@nessie/team-admin'
import { z } from 'zod'
import {
  ExecutorAccessViewSchema, ExecutorRecordSchema, OriginatingExecutorWorkspaceReviewRecordSchema,
} from '../../contracts/executors.js'
import {
  FolderSyncComputersResponseSchema, FolderSyncStatusQuerySchema, FolderSyncStatusResponseSchema,
} from '../../contracts/executor-folder-sync.js'
import { pauseComputer } from '../../routes/dev-machines.js'
import { hydrateDevMachines } from '../../routes/dev-machine-display.js'
import { notifyExecutorLeaseChanges } from '../../routes/executor-leases.js'
import { hydrateExecutorOwners, readExecutorPersonNames } from '../../routes/executor-person-displays.js'
import { readExecutorSessionShares } from '../../routes/executor-session-people.js'
import { notifyExecutorStatus } from '../../routes/executor-status-events.js'
import { withT3OrganizeAccess } from '../../services/dev-thread-organize.js'
import { prepareExecutorAssignmentPeople } from '../../services/executor-assignment-people.js'
import { listExecutorMachineLeases, listOwnExecutorConversationLeases } from '../../services/executor-lease-reads.js'
import { getExecutorAttentionSummary, listExecutorAgentAccess } from '../../services/executor-management-reads.js'
import { executorOwnerConfirmationNeededForViewer } from '../../services/executor-owner-confirmation.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'
import { change, read, type Call } from './dev-access.js'

const id = z.string().uuid()
const machine = { executorId: id }
const missing = { error: 'EXECUTOR_NOT_FOUND' }
const page = PaginationParamsSchema.shape
const directory = z.object({
  view: z.enum(['directory', 'dev_machines', 'attention', 'features', 'leases', 'folder_sync', 'drafts'])
    .default('directory'),
  ...ExecutorListQuerySchema.shape, ownership: z.enum(['mine', 'shared']).optional(),
  ...page, page: z.boolean().optional().describe('Request a cursor page even without filters.'),
  threadId: id.optional(),
}).strict()
const computer = z.object({
  ...machine, aspect: z.enum(['detail', 'monitor', 'access', 'agents', 'agent_candidates', 'sharing', 'leases',
    'folder_sync', 'dev_settings', 't3_connect']).default('detail'),
  ...ExecutorAgentAccessListQuerySchema.shape, ...FolderSyncStatusQuerySchema.shape,
}).strict()
const sessionList = z.object({
  source: z.enum(['t3', 'native', 'catalog']), executorId: id.optional(), ...page,
  catalogSource: ExecutorSessionSourceFilterSchema.optional(),
  pageSource: NativeSessionSourceSchema.optional().describe('Required with a catalog cursor. Use the page’s source.'),
}).strict()
const session = z.object({
  ...machine, sessionId: id, view: z.enum(['summary', 'transcript', 'shares']).default('summary'),
  after: ExecutorTranscriptCursorSchema.optional(),
}).strict()
const sharing = ExecutorSharingUpdateSchema.shape.change
const update = z.discriminatedUnion('action', [
  ExecutorRenameSchema.extend({ ...machine, action: z.literal('rename') }),
  z.object({ ...machine, action: z.literal('dev_settings'), settings: DevMachineSettingsUpdateSchema }).strict(),
  DevPauseBodySchema.extend({ ...machine, action: z.literal('pause') }),
  z.object({ ...machine, action: z.literal('resume') }).strict(),
  z.object({ ...machine, action: z.literal('t3_sessions_toggle'), enabled: z.boolean() }).strict(),
  z.object({ ...machine, action: z.literal('sharing'), change: sharing }).strict(),
])

async function listComputers({ deps, actor }: Call, input: Record<string, unknown>) {
  const { prisma, encryptionKeyRing } = deps
  const { view, projectId, ownership, threadId, page: paged, ...pagination } = directory.parse(input)
  if (view === 'folder_sync')
    return FolderSyncComputersResponseSchema.parse(await listFolderSyncComputers(prisma, actor))
  if (view === 'drafts')
    return OriginatingExecutorWorkspaceReviewRecordSchema.array().parse(
      await listOriginatingExecutorWorkspaceReviews(prisma, encryptionKeyRing, actor))
  if (view === 'features') return DevFeaturesSchema.parse({ otherSessions: await isOtherCodingSessionsEnabled() })
  if (view === 'leases') {
    if (!threadId) return { error: 'A conversation threadId is required.' }
    const leases = await listOwnExecutorConversationLeases(prisma, actor,
      ExecutorLeaseListQuerySchema.parse({ threadId }))
    return ExecutorConversationLeaseRecordSchema.array().parse(leases)
  }
  if (view === 'attention')
    return ExecutorAttentionSummarySchema.parse(await getExecutorAttentionSummary(prisma, actor))
  if (view === 'dev_machines') {
    const machines = await readDevMachines(prisma, encryptionKeyRing, actor)
    return DevMachinesResponseSchema.parse({ machines: await hydrateDevMachines(deps, actor, machines) })
  }
  const hydrate = (rows: unknown) => hydrateExecutorOwners(deps, actor, ExecutorRecordSchema.array().parse(rows))
  if (paged || ownership || Object.keys(pagination).length) {
    if (projectId) return { error: 'Use projectId alone or page the directory without a project.' }
    const result = await listExecutorIndex(prisma, actor, { ...pagination, ownership })
    return { data: await hydrate(result.data), meta: result.meta }
  }
  const rows = projectId ? await listExecutorsForProject(prisma, actor, projectId)
    : await listVisibleExecutors(prisma, actor)
  return { data: await hydrate(rows) }
}

async function getComputer({ deps, actor }: Call, input: Record<string, unknown>, context: McpToolContext) {
  const { executorId, aspect, conflictsCursor, ...query } = computer.parse(input)
  const { prisma, encryptionKeyRing } = deps
  switch (aspect) {
    case 'detail': {
      const found = await getExecutorForUser(prisma, actor, executorId)
      if (!found) return missing
      const ownerConfirmationNeeded = await executorOwnerConfirmationNeededForViewer(prisma, actor, executorId)
      return ExecutorRecordSchema.parse({ ...found.executor,
        ...(ownerConfirmationNeeded ? { ownerConfirmationNeeded } : {}) })
    }
    case 'monitor': {
      const view = await readExecutorMonitor(prisma, encryptionKeyRing, actor, executorId)
      return view ? ExecutorMonitorViewSchema.parse(view) : missing
    }
    case 'agents':
    case 'agent_candidates': {
      const result = await listExecutorAgentAccess(prisma, actor, executorId, query, aspect === 'agent_candidates')
      return { data: ExecutorAgentAccessRecordSchema.array().parse(result.data), meta: result.meta }
    }
    case 'access':
    case 'sharing': {
      const { uoaIdentityDirectory } = context
      if (!uoaIdentityDirectory) return { error: 'ROSTER_UNAVAILABLE' }
      const people = await prepareExecutorAssignmentPeople({ prisma, uoaIdentityDirectory }, actor)
      if (aspect === 'access') {
        const access = await getExecutorAccessView(prisma, actor, executorId, people)
        return access ? ExecutorAccessViewSchema.parse(access) : missing
      }
      const view = await getExecutorSharing(prisma, actor, executorId, selectedTeamIdOf(actor.tenant), people)
      const names = await readExecutorPersonNames(deps, actor, [...view.people, ...view.availablePeople]
        .map(person => person.userId))
      return ExecutorSharingViewSchema.parse({ ...view,
        people: view.people.map(person => ({ ...person, name: names.get(person.userId) ?? null })),
        availablePeople: view.availablePeople.map(person => ({ ...person, name: names.get(person.userId) ?? null })),
      })
    }
    case 'leases':
      return ExecutorMachineLeaseRecordSchema.array().parse(await listExecutorMachineLeases(prisma, actor, executorId))
    case 'folder_sync':
      return FolderSyncStatusResponseSchema.parse(await readFolderSyncStatus(prisma, actor, executorId,
        { conflictsCursor }))
    case 'dev_settings': {
      const settings = await devMachineSettings(prisma, encryptionKeyRing, actor, executorId)
      return settings ? DevMachineSettingsSchema.parse(settings) : missing
    }
    case 't3_connect': {
      const computers = await readT3Computers(prisma, encryptionKeyRing, actor)
      return T3ComputersSchema.parse(computers).find(row => row.id === executorId) ?? missing
    }
  }
}

async function listSessions({ deps, actor }: Call, input: Record<string, unknown>, context: McpToolContext) {
  const { source, executorId, catalogSource, pageSource, ...pagination } = sessionList.parse(input)
  const { prisma, encryptionKeyRing } = deps
  if (source !== 'catalog' && (catalogSource || pageSource))
    return { error: 'Use catalogSource and pageSource only with source catalog.' }
  if (source === 't3') {
    if (Object.keys(pagination).length)
      return { error: 'For paged T3 results use nessie_t3_session_list. Set state to all for finished sessions.' }
    const lists = await readT3SessionLists(prisma, encryptionKeyRing, actor, executorId)
    return T3SessionListsSchema.parse(await withT3OrganizeAccess(deps, actor, lists))
  }
  if (source === 'native') {
    const result = await listExecutorHostSessions(prisma, actor, executorId, pagination)
    return { data: ExecutorHostSessionListSchema.parse(result.data), meta: result.meta }
  }
  if (pagination.direction) return { error: 'Use a pageSource and cursor to continue the catalog.' }
  const query = ExecutorSessionCatalogQuerySchema.safeParse({ executorId, source: catalogSource, pageSource,
    cursor: pagination.cursor, limit: pagination.limit })
  if (!query.success) return { error: 'INVALID_INPUT', issues: query.error.issues }
  if (!context.publicOrigin) return { error: 'CATALOG_UNAVAILABLE' }
  const catalog = await listExecutorSessionCatalog(prisma, actor, query.data, context.publicOrigin,
    { otherSessions: await isOtherCodingSessionsEnabled() })
  return ExecutorSessionCatalogSchema.parse(catalog)
}

async function getSession({ deps, actor }: Call, input: Record<string, unknown>, context: McpToolContext) {
  const { view, after, ...target } = session.parse(input)
  if (view === 'shares') return ExecutorSessionSharesSchema.parse(await readExecutorSessionShares(deps, actor, target))
  const { prisma, encryptionKeyRing } = deps
  if (view === 'transcript') {
    const result = await readExecutorSessionTranscript(prisma, encryptionKeyRing, actor, target, after ?? 0)
    return ExecutorTranscriptPageSchema.parse(result)
  }
  const summary = ExecutorSessionViewResponseSchema.parse(
    await readExecutorSessionView(prisma, encryptionKeyRing, actor, target))
  const url = await context.teamUrl?.(`/admin/computers/${target.executorId}/sessions/${target.sessionId}`, null)
  return url ? { ...summary, url } : summary
}

async function updateComputer({ deps, actor }: Call, input: Record<string, unknown>, context: McpToolContext) {
  const parsed = update.safeParse(input)
  if (!parsed.success) return { error: 'INVALID_INPUT', issues: parsed.error.issues }
  const body = parsed.data
  const { executorId } = body
  const { prisma, encryptionKeyRing } = deps
  const { realtime, uoaIdentityDirectory, humanAuthority } = context
  const status = async () => {
    if (realtime) await notifyExecutorStatus({ prisma, realtimeHub: realtime }, console, executorId,
      actor.tenant.organizationId)
  }
  switch (body.action) {
    case 'rename': {
      const result = await renameExecutor(prisma, actor, { executorId, label: body.label })
      await status()
      return result
    }
    case 'dev_settings': {
      const result = await devMachineSettings(prisma, encryptionKeyRing, actor, executorId, body.settings)
      if (!result) return missing
      await status()
      return DevMachineSettingsSchema.parse(result)
    }
    case 'pause':
    case 'resume': {
      const result = await pauseComputer({ ...deps, humanAuthority }, actor, executorId,
        body.action === 'pause' ? { until: body.until } : null)
      if (!('error' in result)) await status()
      return result
    }
    case 't3_sessions_toggle':
      if (!await setT3SessionList(prisma, actor, executorId, body.enabled)) return missing
      await status()
      return { updated: true }
    case 'sharing': {
      if (!uoaIdentityDirectory) return { error: 'ROSTER_UNAVAILABLE' }
      const prepared = await prepareExecutorAssignmentPeople({ prisma, uoaIdentityDirectory }, actor)
      const leases = await updateExecutorSharing(prisma, actor,
        { executorId, teamId: selectedTeamIdOf(actor.tenant), change: body.change }, prepared)
      if (realtime) await notifyExecutorLeaseChanges({ realtimeHub: realtime }, console, leases)
      await status()
      return { updated: true }
    }
  }
}

export const computerTools: McpToolDefinition[] = [
  read({
    name: 'nessie_computers_list', title: 'List Nessie Computers',
    description: 'Read the directory by project or page by cursor and ownership. For leases pass the Nessie '
      + 'conversation threadId. Use drafts for your workspace reviews or folder_sync for sync and conflicts.',
    inputSchema: directory.shape, strictInput: true,
  }, listComputers),
  read({
    name: 'nessie_computer_get', title: 'Inspect a Nessie Computer',
    description: 'Read one aspect. Monitor includes resource and provider usage. Use q and cursor for agents.',
    inputSchema: computer.shape, strictInput: true,
  }, getComputer),
  read({
    name: 'nessie_computer_sessions_list', title: 'List sessions by source',
    description: 'Read live T3 lists without pagination. For native sessions use meta.nextCursor as cursor. '
      + 'For catalog keep the filters and pass the chosen page’s source and nextCursor as pageSource and cursor.',
    inputSchema: sessionList.shape, strictInput: true,
  }, listSessions),
  read({
    name: 'nessie_computer_session_get', title: 'Read a native coding session',
    description: 'Read a session, its shares or a transcript page after a numeric cursor.',
    inputSchema: session.shape, strictInput: true,
  }, getSession),
  change({
    name: 'nessie_computer_update', title: 'Update a Nessie Computer',
    description: 'Rename, patch settings, pause until a time or null, resume, toggle T3 or change sharing.',
    inputSchema: { ...machine, action: z.enum(['rename', 'dev_settings', 'pause', 'resume', 't3_sessions_toggle',
      'sharing']), label: ExecutorRenameSchema.shape.label.optional(),
      settings: DevMachineSettingsUpdateSchema.optional(),
      until: DevPauseBodySchema.shape.until.optional(), enabled: z.boolean().optional(), change: sharing.optional() },
    strictInput: true,
    effectForInput: input => {
      if (input.action === 't3_sessions_toggle' && input.enabled === false) return 'delete'
      if (input.action !== 'sharing') return 'write'
      const parsed = sharing.safeParse(input.change)
      if (!parsed.success) return 'write'
      const grant = parsed.data
      return (grant.kind === 'person' ? grant.role === null : !grant.enabled) ? 'delete' : 'write'
    },
  }, updateComputer),
  change({
    name: 'nessie_computer_lease_end', title: 'End your conversation lease',
    description: 'End your own conversation’s access to local apps on a computer.',
    inputSchema: { leaseId: id }, strictInput: true,
  }, async ({ deps, actor }, input, { realtime }) => {
    const result = await endExecutorConversationLease(deps.prisma, actor,
      { leaseId: id.parse(input.leaseId), holderOnly: true })
    if (result.ended && realtime) await notifyExecutorLeaseChanges({ realtimeHub: realtime }, console, [result.lease])
    return ExecutorLeaseEndResponseSchema.parse({ ended: result.ended, leaseId: result.lease.id })
  }, 'delete'),
]
