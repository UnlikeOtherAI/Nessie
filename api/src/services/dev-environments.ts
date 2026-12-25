import { buildVisibleAgentWhere } from '@nessie/db'
import { liveDevThreadStates, verifiedDevEnvironmentMachine, verifiedDevEnvironmentMachines } from '@nessie/executor-manage'
import { AgentToolPolicyError, mailboxPersonalAssistantWhere } from '@nessie/team-admin'
import { DEV_T3_CATALOG_ID, DEV_T3_GRANT, DevT3Error, devThreadGrantees, devT3Connection, isDevThreadGrant,
  setAgentToolPolicyForRegistryEntry, type SecretResolver } from '@nessie/mcp-manage'
import type { DevEnvironment, DevEnvironmentsResponse } from '@nessie/schemas'
import type { DevEnvironment as StoredEnvironment, Prisma, PrismaClient } from '@prisma/client'

export type DevViewer = { organizationId: string; teamId: string; userId: string; uoaMembershipVerified: boolean }
export class DevAccessError extends Error {
  constructor(readonly code: 'NOT_FOUND' | 'CONFLICT' | 'REGISTRATION_UNAVAILABLE' | 'HOST_NOT_VERIFIED') { super(code) }
}

const personal = (viewer: DevViewer) => ({ organizationId: viewer.organizationId, catalogEntryId: DEV_T3_CATALOG_ID,
  scopeType: 'user' as const, scopeId: viewer.userId, installedBy: viewer.userId })

export async function presentEnvironment(prisma: PrismaClient, resolver: SecretResolver, row: StoredEnvironment,
  viewer: DevViewer, preloaded?: {
    instance?: { id: string; installedBy: string | null; scopeId: string | null; accountLabel: string };
    verifiedMachineId?: string | null;
  }): Promise<DevEnvironment> {
  if (!row.instanceId) throw new DevAccessError('NOT_FOUND')
  const instance = preloaded?.instance ?? await prisma.mcpServerInstance.findFirstOrThrow({ where: {
    id: row.instanceId, organizationId: viewer.organizationId, catalogEntryId: DEV_T3_CATALOG_ID, scopeType: 'user',
  } })
  const viewerOwns = instance.installedBy === viewer.userId && instance.scopeId === viewer.userId
  const agentIds = await devThreadGrantees(prisma, row.instanceId, viewer.organizationId)
  const agents = agentIds.length ? await prisma.agent.findMany({
    where: { organizationId: viewer.organizationId, teamId: viewer.teamId, id: { in: agentIds }, OR: [
      buildVisibleAgentWhere(viewer), ...(viewerOwns ? [mailboxPersonalAssistantWhere(viewer.userId)] : []),
    ] },
    take: 50, orderBy: [{ name: 'asc' }, { id: 'asc' }], select: { id: true, name: true },
  }) : []
  let state: DevEnvironment['state'] = 'connected'
  let label = instance.accountLabel || 'T3 Code'
  try {
    const { client } = await devT3Connection(prisma, resolver, viewer.organizationId, instance.id, null)
    const environment = await client.environment()
    if (viewerOwns && row.remoteEnvironmentId !== environment.environmentId) {
      await prisma.devEnvironment.updateMany({ where: { id: row.id, instanceId: instance.id,
        remoteEnvironmentId: row.remoteEnvironmentId }, data: { remoteEnvironmentId: environment.environmentId } })
    }
    label = environment.label.slice(0, 200)
  } catch (error) {
    if (!(error instanceof DevT3Error)) throw error
    state = error.state === 'signed_out' ? 'signed_out' : 'unreachable'
  }
  const machineId = preloaded && 'verifiedMachineId' in preloaded
    ? preloaded.verifiedMachineId ?? null
    : row.machineId
      ? await verifiedDevEnvironmentMachine(prisma, viewer, row.instanceId, row.machineId) : null
  return { id: row.id, label, machineId, state, viewerOwns, agents, projects: [] }
}

const hostFromTransport = (transportConfig: unknown): string | null => {
  if (!transportConfig || typeof transportConfig !== 'object' || Array.isArray(transportConfig)) return null
  const url = (transportConfig as { url?: unknown }).url
  if (typeof url !== 'string' || !url.trim()) return null
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.host || null : null
  } catch {
    return null
  }
}

export const formatUnregisteredDevEnvironments = (
  instances: readonly { id: string; accountLabel: string; transportConfig?: unknown }[],
): DevEnvironmentsResponse['unregistered'] => {
  const withHost = instances.map(instance => {
    const host = hostFromTransport(instance.transportConfig)
    const accountLabel = instance.accountLabel.trim()
    const base = (accountLabel || (host ? `T3 Code (${host})` : 'T3 Code')).slice(0, 200)
    return { instanceId: instance.id, host, base }
  })
  const baseCounts = new Map<string, number>()
  for (const item of withHost) baseCounts.set(item.base, (baseCounts.get(item.base) ?? 0) + 1)
  const refined = withHost.map(item => {
    const duplicate = (baseCounts.get(item.base) ?? 0) > 1
    const label = duplicate && item.host && !item.base.includes(item.host)
      ? `${item.base} (${item.host})`.slice(0, 200)
      : item.base
    return { instanceId: item.instanceId, label }
  })
  const refinedCounts = new Map<string, number>()
  for (const item of refined) refinedCounts.set(item.label, (refinedCounts.get(item.label) ?? 0) + 1)
  const seen = new Map<string, number>()
  return refined.map(item => {
    if ((refinedCounts.get(item.label) ?? 0) <= 1) return item
    const index = (seen.get(item.label) ?? 0) + 1
    seen.set(item.label, index)
    const suffix = ` (#${index})`
    return { instanceId: item.instanceId, label: `${item.label.slice(0, 200 - suffix.length)}${suffix}` }
  })
}

export async function devEnvironments(prisma: PrismaClient, resolver: SecretResolver, viewer: DevViewer)
  : Promise<DevEnvironmentsResponse> {
  const [rows, instances] = await Promise.all([
    prisma.devEnvironment.findMany({ where: { organizationId: viewer.organizationId,
      teamId: viewer.teamId, instanceId: { not: null } }, orderBy: { id: 'asc' }, take: 200 }),
    prisma.mcpServerInstance.findMany({
      where: { ...personal(viewer), lifecycleState: 'active' },
      select: { id: true, accountLabel: true, transportConfig: true },
      orderBy: { id: 'asc' },
    }),
  ])
  const rowInstanceIds = rows.flatMap(row => row.instanceId ? [row.instanceId] : [])
  const registered = new Set(rowInstanceIds)
  if (rows.length >= 200 && instances.length) {
    const extra = await prisma.devEnvironment.findMany({
      where: { organizationId: viewer.organizationId, teamId: viewer.teamId,
        instanceId: { in: instances.map(x => x.id) } }, select: { instanceId: true },
    })
    for (const item of extra) if (item.instanceId) registered.add(item.instanceId)
  }
  const [rowInstances, verifiedMachines] = await Promise.all([
    rowInstanceIds.length ? prisma.mcpServerInstance.findMany({
      where: { id: { in: rowInstanceIds }, organizationId: viewer.organizationId,
        catalogEntryId: DEV_T3_CATALOG_ID, scopeType: 'user' },
      select: { id: true, installedBy: true, scopeId: true, accountLabel: true },
    }) : [],
    verifiedDevEnvironmentMachines(prisma, viewer, rows.flatMap(row => row.instanceId && row.machineId
      ? [{ instanceId: row.instanceId, expectedId: row.machineId }] : [])),
  ])
  const instanceById = new Map(rowInstances.map(instance => [instance.id, instance]))
  const environments: DevEnvironment[] = []
  for (let index = 0; index < rows.length; index += 5) {
    environments.push(...await Promise.all(rows.slice(index, index + 5).map(row =>
      presentEnvironment(prisma, resolver, row, viewer, {
        instance: row.instanceId ? instanceById.get(row.instanceId) : undefined,
        verifiedMachineId: row.instanceId && row.machineId ? (verifiedMachines.get(row.instanceId) ?? null) : null,
      }))))
  }
  return {
    environments,
    unregistered: formatUnregisteredDevEnvironments(instances.filter(x => !registered.has(x.id)).slice(0, 50)),
  }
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
    await tx.toolGrant.deleteMany({ where: { tool: { mcpInstanceId: instanceId }, agent: { teamId: scope.teamId } } })
    await tx.devEnvironment.update({ where: { id: change.id, instanceId },
      data: { instanceId: null, machineId: null } })
    return null
  }
  if (change.machineId && !await verifiedDevEnvironmentMachine(tx, scope, instanceId, change.machineId)) {
    throw new DevAccessError('HOST_NOT_VERIFIED')
  }
  if (change.action === 'update') {
    await tx.$queryRaw`SELECT id FROM dev_environments WHERE id = ${change.id}::uuid FOR UPDATE`
    const current = await tx.devEnvironment.findUniqueOrThrow({ where: { id: change.id } })
    if (current.machineId !== change.machineId && await tx.devThreadLink.count({ where: {
      environmentId: current.id, state: { in: [...liveDevThreadStates] },
    } })) throw new DevAccessError('CONFLICT')
    return tx.devEnvironment.update({ where: { id: change.id }, data: { machineId: change.machineId } })
  }
  if (instance.lifecycleState !== 'active' || await tx.devEnvironment.count({ where: { ...scope, instanceId } })) {
    throw new DevAccessError('REGISTRATION_UNAVAILABLE')
  }
  // Use for Dev inherits the computer's normal session admission checks. Never
  // infer a pairing from a label, another owner's machine or an ambiguous match.
  const machineId = change.machineId ?? await verifiedDevEnvironmentMachine(tx, scope, instanceId)
  return tx.devEnvironment.create({ data: { ...scope, machineId, instanceId } })
}

const isPreapprovedDevThreadAgent = (
  agent: { recruitKey: string | null; toolPolicy: unknown },
  projectOperatorEnabled: boolean,
): boolean => {
  const policy = agent.toolPolicy && typeof agent.toolPolicy === 'object' && !Array.isArray(agent.toolPolicy)
    ? agent.toolPolicy as Record<string, unknown>
    : {}
  if (policy.dev_thread_start === false) return false
  return (projectOperatorEnabled && policy.project_operator === true) || agent.recruitKey === 'cto'
}

/**
 * When a developer registers a T3 Code connection for Dev in the selected team,
 * pre-approve reachable shared team-visible CTO / project-operator agents through
 * the same per-agent grant writer Accounts uses. Owners can still revoke or change
 * any grant in Admin › Apps and connections.
 */
export async function grantPreapprovedDevEnvironmentAgents(
  prisma: PrismaClient,
  viewer: DevViewer,
  instanceId: string,
): Promise<string[]> {
  const entry = await prisma.toolRegistryEntry.findFirst({
    where: {
      mcpInstanceId: instanceId,
      organizationId: viewer.organizationId,
      toolId: `mcp:${instanceId}:${DEV_T3_GRANT.name}`,
      enabled: true,
      status: 'active',
    },
    select: { id: true, metadata: true },
  })
  if (!entry || !isDevThreadGrant(entry.metadata)) return []
  const projectOperatorDisabled = await prisma.toolRegistryEntry.count({
    where: {
      organizationId: viewer.organizationId,
      builtin: true,
      scopeKey: 'builtin',
      toolId: 'project_operator',
      enabled: false,
    },
  }) > 0
  const candidates = await prisma.agent.findMany({
    where: {
      AND: [
        buildVisibleAgentWhere(viewer),
        { agentKind: 'shared', visibility: 'team', parentAgentId: null, systemManaged: false, deletedAt: null },
      ],
    },
    orderBy: { id: 'asc' },
    select: { id: true, recruitKey: true, toolPolicy: true },
  })
  const eligible = candidates.filter(agent => isPreapprovedDevThreadAgent(agent, !projectOperatorDisabled))
  const granted: string[] = []
  for (const agent of eligible) {
    try {
      await setAgentToolPolicyForRegistryEntry(prisma, {
        actorUserId: viewer.userId,
        actorTeamId: viewer.teamId,
        agentId: agent.id,
        enabled: true,
        organizationId: viewer.organizationId,
        toolRegistryEntryId: entry.id,
      })
      granted.push(agent.id)
    } catch (error) {
      if (!(error instanceof AgentToolPolicyError)) throw error
    }
  }
  return granted
}
