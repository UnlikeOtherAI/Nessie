import { memberCanUseTeamSection, projectInTeamWhere, selectedTeamIdOf } from '@nessie/db'
import type { EncryptionKeyRingInput, HumanAuthorityAdmission } from '@nessie/runtime'
import { DEV_T3_CATALOG_ID, isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'
import { canActorEditProjectBoards, findEntitledAgent, projectSetupComputers,
  projectSetupRepositories, projectSetupTools } from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { readDevT3Connection } from './dev-t3-connection.js'
import { devThreadGrantees } from './dev-t3-permission.js'
import type { SecretResolver } from './secret-resolver.js'

const id = z.string().uuid()
export const ProjectSetupInput = z.object({
  projectId: id, agentId: id, boardId: id.optional(), columnIds: z.array(id).max(50).optional(),
  environmentId: id.optional(), t3ProjectId: z.string().min(1).max(200).optional(),
  resume: z.object({ id, version: z.literal(1) }).strict().optional(),
}).strict()
type Selection = z.infer<typeof ProjectSetupInput>
type Context = {
  db: PrismaClient; actor: AuthorizedActionContext; resolver?: SecretResolver; encryption?: EncryptionKeyRingInput
  humanAuthority?: HumanAuthorityAdmission; connect?: typeof readDevT3Connection
}

async function workspace(ctx: Context, input: Selection, assigned: string[]) {
  const { db, actor, resolver, connect = readDevT3Connection } = ctx
  const { organizationId } = actor.tenant
  const userId = actor.actor.actorId
  const teamId = selectedTeamIdOf(actor.tenant)
  const ownsGrant = async (instanceId: string) => {
    const instance = await db.mcpServerInstance.findFirst({ where: { id: instanceId, organizationId,
      catalogEntryId: DEV_T3_CATALOG_ID, scopeType: 'user', installedBy: userId, scopeId: userId,
      lifecycleState: 'active' }, select: { id: true } })
    return Boolean(instance && (await devThreadGrantees(db, instance.id, organizationId)).includes(input.agentId))
  }
  const rows = await db.devEnvironment.findMany({ where: { organizationId, teamId, instanceId: { not: null },
    ...(input.environmentId ? { id: input.environmentId } : {}) }, orderBy: { id: 'asc' } })
  const accessible = []
  for (const row of rows) {
    if (!row.instanceId) continue
    if (await ownsGrant(row.instanceId)) accessible.push({ ...row, instanceId: row.instanceId })
    if (accessible.length > 1) break  // Require an explicit environment when the choice is ambiguous.
  }
  const env = accessible.length === 1 ? accessible[0] : undefined
  const paired = Boolean(env?.machineId && assigned.includes(env.machineId))
  if (!env || !resolver || !input.t3ProjectId) return { granted: accessible.length > 0, paired, confirmed: false }
  // Only a specific project, via the existing read-only client. Never enumerate
  // projects or read, link or launch threads here.
  let confirmed = false
  try {
    const client = await connect(db, resolver, organizationId, env.instanceId, AbortSignal.timeout(15_000))
    const project = await client.projectRead(input.t3ProjectId)
    confirmed = project.id === input.t3ProjectId
  } catch {
    // The project cannot be confirmed. Never put a provider error in a project reply.
  }
  if (!await ownsGrant(env.instanceId) || !await db.devEnvironment.count({ where: {
    id: env.id, instanceId: env.instanceId, teamId, organizationId, machineId: env.machineId,
  } })) return { granted: false, paired: false, confirmed: false }
  return { granted: true, paired, confirmed }
}

/** Returns only project facts and action links. The worker establishes the
 * current conversation and grant before allowing either reference operation. */
export async function readProjectSetup(ctx: Context, input: Selection, mode: 'private' | 'project' | 'app') {
  const { db, actor, humanAuthority, encryption } = ctx
  const { organizationId } = actor.tenant
  const teamId = selectedTeamIdOf(actor.tenant)
  const userId = actor.actor.actorId
  const { agentId, projectId, resume } = input
  const scope = { organizationId, teamId, projectId, requesterId: userId, agentId }
  if (actor.actor.actorType !== 'user' || actor.actionContext.agentCredentialId
    || (actor.actionContext.effectiveUserId && actor.actionContext.effectiveUserId !== userId)
    || !await canActorEditProjectBoards(db, actor, projectId)
    || !await db.project.count({ where: { id: projectId, organizationId, ...projectInTeamWhere(teamId),
      channelRoot: false, deletedAt: null, archivedAt: null } })) return null
  if (!actor.actionContext.uoaIdentity && !await db.teamMember.count({ where: { userId, teamId } })) return null
  const agent = await findEntitledAgent(db, agentId, { organizationId, teamId, userId, sourceActor: actor,
    includeUnbound: isAdminActor(actor) })
  if (!agent || agent.visibility !== 'team') return null
  if (resume && (mode !== 'project' || input.boardId || input.columnIds)) return null
  const saved = resume ? await db.projectSetupReference.findFirst({ where: { ...scope,
    id: resume.id, version: resume.version,
    expiresAt: { gt: new Date() } } }) : null
  if (resume && !saved) return null
  const boardId = saved?.boardId ?? input.boardId
  const columnIds = saved?.columnIds ?? input.columnIds ?? []
  const boards = await db.board.findMany({
    where: { projectId, organizationId, managedSourceId: null, archivedAt: null },
    orderBy: [{ isDefault: 'desc' }, { position: 'asc' }], select: { id: true, name: true,
      columns: { orderBy: { position: 'asc' }, select: { id: true, name: true, category: true } } } })
  const board = boardId ? boards.find(item => item.id === boardId) : boards[0]
  if ((boardId && !board) || columnIds.some(key => !board?.columns.some(col => col.id === key))) return null
  const rooms = await db.channel.findMany({ where: { organizationId, projectId, visibility: 'public',
    type: 'standard', archivedAt: null, deletedAt: null, systemChannelType: null, dmKey: null,
    agentBindings: { some: { agentId } } }, select: { id: true, label: true } })
  const repositories = await projectSetupRepositories(db, { organizationId, projectId, teamId, humanAuthority })
  const dev = await memberCanUseTeamSection(db, teamId, userId, 'dev')
  const computer = dev ? await projectSetupComputers(db, actor, agentId, encryption)
    : { assigned: false, assignedIds: [], testRoute: false }
  const t3 = dev ? await workspace(ctx, input, computer.assignedIds)
    : { granted: false, confirmed: false, paired: false }
  const settings = board ? `/projects/${projectId}/boards/${board.id}/settings` : `/projects/${projectId}/board`
  const missing: { item: string; who: string; link: string }[] = []
  const need = (item: string, who: string, link: string) => missing.push({ item, who, link })
  if (!board) need('Create a native board with ticket_board_create', 'board editor', settings)
  else if (!columnIds.length) need('Choose the start column for automatic pickup', 'board editor', settings)
  const { missingTools, operatorGranted } = await projectSetupTools(db, organizationId, agent.toolPolicy)
  if (mode !== 'app' && !operatorGranted) return null
  const agentLink = `/admin/agents/${agentId}`
  if (!rooms.length) need('Bind the agent to a public project room', 'agent owner', agentLink)
  if (missingTools.length) need('Grant the required ticket tools', 'agent owner or organisation admin', agentLink)
  if (!repositories.length) need('Connect a project repository', 'board editor', settings)
  if (!dev) need('Dev section access', 'organisation owner or admin', '/dev/machines')
  else {
    if (!computer.assigned) need('Assign the agent to a Nessie Computer', 'computer owner', '/admin/computers')
    if (!t3.granted) need('Grant the agent access to your T3 Code account', 'account owner', '/settings/accounts')
    else if (!t3.confirmed || !t3.paired) need('Check the selected T3 project and computer', 'computer owner', '/dev/machines')
    if (!computer.testRoute) need('Enable builds on an available computer', 'computer owner', '/dev/machines')
  }
  if (!operatorGranted) need('Enable optional Project operator access', 'organisation owner or admin', agentLink)
  const reference = mode === 'private' ? await db.$transaction(async tx => {
    await tx.projectSetupReference.deleteMany({ where: { expiresAt: { lte: new Date() } } })
    return tx.projectSetupReference.create({ data: { ...scope, boardId: board?.id, columnIds,
      expiresAt: new Date(Date.now() + 86_400_000) }, select: { id: true, version: true, expiresAt: true } })
  }) : undefined
  return { projectId, board, boards: boards.map(({ id, name }) => ({ id, name })), columnIds,
    agent: { id: agentId, name: agent.name }, rooms, missingTools, operatorGranted, repositories,
    computerAssigned: computer.assigned,
    t3, testRouteAvailable: computer.testRoute, missing, nextLink: missing[0]?.link ?? `${agentLink}?tab=schedule`, reference,
    authority: 'Visible for setup only. You are not authorised to launch work from this conversation.',
    authorisedToLaunch: false }
}
