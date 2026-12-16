import { buildVisibleAgentWhere } from '@nessie/db'
import { currentT3Host, liveDevThreadStates, executorInSelectedTeamWhere } from '@nessie/executor-manage'
import { mailboxPersonalAssistantWhere } from '@nessie/team-admin'
import { DEV_T3_CATALOG_ID, DevT3Error, devThreadGrantees, devT3Connection,
  type SecretResolver } from '@nessie/mcp-manage'
import type { DevEnvironment, DevEnvironmentsResponse } from '@nessie/schemas'
import type { DevEnvironment as StoredEnvironment, Prisma, PrismaClient } from '@prisma/client'

export type DevViewer = { organizationId: string; teamId: string; userId: string; uoaMembershipVerified: boolean }
export class DevAccessError extends Error {
  constructor(readonly code: 'NOT_FOUND' | 'CONFLICT' | 'REGISTRATION_UNAVAILABLE') { super(code) }
}

const personal = (viewer: DevViewer) => ({ organizationId: viewer.organizationId, catalogEntryId: DEV_T3_CATALOG_ID,
  scopeType: 'user' as const, scopeId: viewer.userId, installedBy: viewer.userId })

export async function presentEnvironment(prisma: PrismaClient, resolver: SecretResolver, row: StoredEnvironment,
  viewer: DevViewer): Promise<DevEnvironment> {
  if (!row.instanceId) throw new DevAccessError('NOT_FOUND')
  const instance = await prisma.mcpServerInstance.findFirstOrThrow({ where: {
    id: row.instanceId, organizationId: viewer.organizationId, catalogEntryId: DEV_T3_CATALOG_ID, scopeType: 'user',
  } })
  const viewerOwns = instance.installedBy === viewer.userId && instance.scopeId === viewer.userId
  const agentIds = await devThreadGrantees(prisma, row.instanceId, viewer.organizationId)
  const agents = await prisma.agent.findMany({
    where: { organizationId: viewer.organizationId, teamId: viewer.teamId, id: { in: agentIds }, OR: [
      buildVisibleAgentWhere(viewer), ...(viewerOwns ? [mailboxPersonalAssistantWhere(viewer.userId)] : []),
    ] },
    take: 50, orderBy: [{ name: 'asc' }, { id: 'asc' }], select: { id: true, name: true },
  })
  let state: DevEnvironment['state'] = 'connected'
  let projects: DevEnvironment['projects'] = []
  let label = instance.accountLabel || 'T3 Code'
  try {
    const { client } = await devT3Connection(prisma, resolver, viewer.organizationId, instance.id, null)
    const environment = await client.environment()
    if (viewerOwns) projects = await client.projects()
    label = environment.label.slice(0, 200)
  } catch (error) {
    if (!(error instanceof DevT3Error)) throw error
    state = error.state === 'signed_out' ? 'signed_out' : 'unreachable'
  }
  return { id: row.id, label, machineId: row.machineId, state, viewerOwns, agents, projects }
}

export async function devEnvironments(prisma: PrismaClient, resolver: SecretResolver, viewer: DevViewer)
  : Promise<DevEnvironmentsResponse> {
  const rows = await prisma.devEnvironment.findMany({ where: { organizationId: viewer.organizationId,
    teamId: viewer.teamId, instanceId: { not: null } }, orderBy: { id: 'asc' }, take: 200 })
  const instances = await prisma.mcpServerInstance.findMany({ where: personal(viewer),
    select: { id: true, accountLabel: true }, orderBy: { id: 'asc' } })
  const registered = new Set((await prisma.devEnvironment.findMany({
    where: { instanceId: { in: instances.map(x => x.id) } }, select: { instanceId: true },
  })).map(x => x.instanceId))
  const environments: DevEnvironment[] = []
  for (let index = 0; index < rows.length; index += 5) {
    environments.push(...await Promise.all(rows.slice(index, index + 5).map(row =>
      presentEnvironment(prisma, resolver, row, viewer))))
  }
  return { environments, unregistered: instances.filter(x => !registered.has(x.id)).slice(0, 50)
    .map(x => ({ instanceId: x.id, label: x.accountLabel || 'T3 Code' })) }
}

type Change = { action: 'create'; instanceId: string; machineId: string | null }
  | { action: 'update'; id: string; machineId: string | null } | { action: 'delete'; id: string }

export async function changeEnvironment(tx: Prisma.TransactionClient, viewer: DevViewer, change: Change) {
  const scope = { organizationId: viewer.organizationId, teamId: viewer.teamId }
  const row = change.action === 'create' ? null : await tx.devEnvironment.findFirst({ where: { ...scope,
    id: change.id } })
  const instanceId = change.action === 'create' ? change.instanceId : row?.instanceId
  if (!instanceId) throw new DevAccessError('NOT_FOUND')
  // The instance lock serializes registration with removal and reconnect.
  await tx.$queryRaw`SELECT id FROM mcp_server_instances WHERE id = ${instanceId}::uuid FOR UPDATE`
  if (row && !await tx.devEnvironment.count({ where: { ...scope, id: row.id, instanceId } })) {
    throw new DevAccessError('NOT_FOUND')
  }
  const instance = await tx.mcpServerInstance.findFirst({ where: { ...personal(viewer), id: instanceId } })
  if (!instance) throw new DevAccessError('NOT_FOUND')
  if (change.action === 'delete') {
    await tx.$queryRaw`SELECT id FROM dev_environments WHERE id = ${change.id}::uuid FOR UPDATE`
    // Preserve each launch's immutable host route for cleanup outside this registration.
    await tx.devTicketWriter.updateMany({ where: { source: 't3', releasedAt: null, withdrawnAt: null,
      organizationId: scope.organizationId, teamId: scope.teamId,
      intent: { path: ['environmentId'], equals: change.id } }, data: { withdrawnAt: new Date() } })
    await tx.toolGrant.deleteMany({ where: { tool: { mcpInstanceId: instanceId } } })
    await tx.devEnvironment.update({ where: { id: change.id, instanceId },
      data: { instanceId: null, machineId: null } })
    return null
  }
  if (change.machineId && !await tx.executor.count({ where: { id: change.machineId,
    organizationId: viewer.organizationId,
    removedAt: null, AND: [await executorInSelectedTeamWhere(tx, scope)] } })) {
    throw new DevAccessError('NOT_FOUND')
  }
  if (change.action === 'update') {
    await tx.$queryRaw`SELECT id FROM dev_environments WHERE id = ${change.id}::uuid FOR UPDATE`
    const current = await tx.devEnvironment.findUniqueOrThrow({ where: { id: change.id } })
    if (current.machineId !== change.machineId && await tx.devThreadLink.count({ where: {
      environmentId: current.id, state: { in: [...liveDevThreadStates] },
    } })) throw new DevAccessError('CONFLICT')
    return tx.devEnvironment.update({ where: { id: change.id }, data: { machineId: change.machineId } })
  }
  if (instance.lifecycleState !== 'active' || await tx.devEnvironment.count({ where: { instanceId } })) {
    throw new DevAccessError('REGISTRATION_UNAVAILABLE')
  }
  // Use for Dev inherits the computer's normal session admission checks. Never
  // infer a pairing from a label, another owner's machine or an ambiguous match.
  let machineId = change.machineId
  const config = instance.transportConfig
  const url = config && typeof config === 'object' && !Array.isArray(config) ? config.url : null
  if (!machineId && typeof url === 'string') {
    const candidates = await tx.executor.findMany({ where: {
      organizationId: viewer.organizationId, pairingOwnerUserId: viewer.userId, scopeKind: 'private',
      removedAt: null, t3ConnectHost: { not: null }, AND: [await executorInSelectedTeamWhere(tx, scope)],
    } })
    const now = new Date()
    const matches = candidates.filter(machine => {
      const host = currentT3Host(machine, viewer.userId, now)
      return host && url === `https://${host}/mcp`
    })
    if (matches.length === 1) machineId = matches[0]!.id
  }
  return tx.devEnvironment.create({ data: { ...scope, machineId, instanceId } })
}
