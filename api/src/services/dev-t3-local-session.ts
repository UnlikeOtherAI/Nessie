import { randomUUID } from 'node:crypto'
import { createMcpSecretResolver, devT3Connection } from '@nessie/mcp-manage'
import { verifiedDevEnvironmentMachines } from '@nessie/executor-manage'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { recordAgentSteeringNotice } from './dev-session-steering-notice.js'
import { getTask } from './tasks.js'
import type { RouteDeps } from '../routes/types.js'

/** What reading or steering a person's T3 session needs, on a page or through a connected app. */
export type T3SessionDeps = Pick<RouteDeps, 'prisma' | 'taskVisibilityFor' | 'personDisplays'> & {
  encryptionKeyRing: EncryptionKeyRingInput
}
export type FlatMessage = { id: string; kind: string; text: string; at: string | null }
export type ProviderOption = { provider: string; label?: string; models: string[] }

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

export function projectFlatMessages(items: readonly unknown[]): FlatMessage[] {
  const out: FlatMessage[] = []
  for (const raw of items) {
    const row = asRecord(raw)
    const item = asRecord(row?.item)
    if (!item) continue
    const type = typeof item.type === 'string' ? item.type : ''
    const id = typeof item.id === 'string' ? item.id : typeof row?.sourceItemId === 'string' ? row.sourceItemId : ''
    if (!id) continue
    const at = typeof item.completedAt === 'string'
      ? item.completedAt
      : typeof item.updatedAt === 'string'
        ? item.updatedAt
        : typeof item.startedAt === 'string' ? item.startedAt : null
    if (type === 'user_message' && typeof item.text === 'string') {
      out.push({ id, kind: 'user', text: item.text, at })
    } else if (type === 'assistant_message' && typeof item.text === 'string') {
      out.push({ id, kind: 'assistant', text: item.text, at })
    } else if (type === 'proposed_plan' && typeof item.markdown === 'string') {
      out.push({ id, kind: 'assistant', text: item.markdown, at })
    } else if (type === 'error') {
      const failure = asRecord(item.failure)
      const message = typeof failure?.message === 'string' ? failure.message : ''
      if (message) out.push({ id, kind: 'status', text: message, at })
    } else if (type === 'system_notice' && typeof item.message === 'string') {
      out.push({ id, kind: 'status', text: item.message, at })
    }
  }
  return out
}

export function mergeT3Providers(
  live: readonly ProviderOption[],
  rows: ReadonlyArray<{ provider?: string; model?: string }>,
): ProviderOption[] {
  const map = new Map<string, { provider: string; label?: string; models: Set<string> }>()
  for (const entry of live) {
    const id = entry.provider.trim()
    if (!id) continue
    const existing = map.get(id) ?? { provider: id, ...(entry.label ? { label: entry.label } : {}), models: new Set() }
    for (const model of entry.models) if (model.trim()) existing.models.add(model.trim())
    map.set(id, existing)
  }
  for (const candidate of rows) {
    const id = candidate.provider?.trim()
    if (!id) continue
    const existing = map.get(id) ?? { provider: id, models: new Set<string>() }
    if (candidate.model?.trim()) existing.models.add(candidate.model.trim())
    map.set(id, existing)
  }
  return [...map.values()].map(entry => ({
    provider: entry.provider,
    ...(entry.label ? { label: entry.label } : {}),
    models: [...entry.models],
  }))
}

export function activeRunIdFromProjection(projection: Record<string, unknown> | null): string | null {
  const runs = Array.isArray(projection?.runs) ? projection.runs : []
  for (let i = runs.length - 1; i >= 0; i--) {
    const run = asRecord(runs[i])
    const status = typeof run?.status === 'string' ? run.status : ''
    if ((status === 'preparing' || status === 'running' || status === 'starting' || status === 'waiting')
      && typeof run?.id === 'string') {
      return run.id
    }
  }
  return null
}

function summarizeModelSelection(value: unknown) {
  const selection = asRecord(value)
  if (typeof selection?.model !== 'string') return null
  return {
    instanceId: typeof selection.instanceId === 'string' ? selection.instanceId : null,
    model: selection.model,
    ...(Array.isArray(selection.options) ? { options: selection.options as unknown[] } : {}),
  }
}

export function summarizeT3Runs(projection: Record<string, unknown> | null) {
  const runs = Array.isArray(projection?.runs) ? projection.runs : []
  return runs.flatMap(entry => {
    const run = asRecord(entry)
    if (!run || typeof run.id !== 'string' || typeof run.status !== 'string') return []
    return [{
      id: run.id,
      status: run.status,
      ordinal: typeof run.ordinal === 'number' ? run.ordinal : 0,
      requestedAt: typeof run.requestedAt === 'string' ? run.requestedAt : null,
      startedAt: typeof run.startedAt === 'string' ? run.startedAt : null,
      completedAt: typeof run.completedAt === 'string' ? run.completedAt : null,
      providerInstanceId: typeof run.providerInstanceId === 'string' ? run.providerInstanceId : null,
      modelSelection: summarizeModelSelection(run.modelSelection),
    }]
  })
}

export function summarizeT3Thread(projection: Record<string, unknown> | null) {
  const thread = asRecord(projection?.thread)
  if (!thread || typeof thread.id !== 'string') return null
  return {
    id: thread.id,
    title: typeof thread.title === 'string' ? thread.title : '',
    projectId: typeof thread.projectId === 'string' ? thread.projectId : null,
    branch: typeof thread.branch === 'string' ? thread.branch : null,
    worktreePath: typeof thread.worktreePath === 'string' ? thread.worktreePath : null,
    providerInstanceId: typeof thread.providerInstanceId === 'string' ? thread.providerInstanceId : null,
    modelSelection: summarizeModelSelection(thread.modelSelection),
    runtimeMode: typeof thread.runtimeMode === 'string' ? thread.runtimeMode : null,
    interactionMode: typeof thread.interactionMode === 'string' ? thread.interactionMode : null,
  }
}

export async function resolveAuthorizedT3Link(
  deps: T3SessionDeps,
  actor: AuthorizedActionContext,
  machineId: string,
  threadId: string,
) {
  const teamId = actor.tenant.teamId
  if (!teamId) return null
  const envs = await deps.prisma.devEnvironment.findMany({
    where: { organizationId: actor.tenant.organizationId, teamId, machineId },
    select: { id: true, instanceId: true },
    take: 20,
  })
  const scope = { organizationId: actor.tenant.organizationId, teamId }
  const verifiedMap = await verifiedDevEnvironmentMachines(deps.prisma, scope,
    envs.flatMap(env => env.instanceId ? [{ instanceId: env.instanceId, expectedId: machineId }] : []))
  const envById = new Map(envs.flatMap(env => env.instanceId && verifiedMap.get(env.instanceId) === machineId
    ? [[env.id, env] as const] : []))
  if (!envById.size) return null
  const link = await deps.prisma.devThreadLink.findFirst({
    where: {
      organizationId: actor.tenant.organizationId,
      teamId,
      environmentId: { in: [...envById.keys()] },
      threadId,
    },
  })
  if (!link) return null
  const visible = await getTask(
    deps.prisma,
    link.taskId,
    actor.tenant.organizationId,
    await deps.taskVisibilityFor(actor),
    actor.actor.actorId,
    actor.actionContext.uoaIdentity,
    deps.personDisplays,
  )
  if (!visible) return null
  return { link, env: envById.get(link.environmentId) ?? null }
}

export async function sendViaAuthorizedT3Link(
  deps: T3SessionDeps,
  actor: AuthorizedActionContext,
  authorized: NonNullable<Awaited<ReturnType<typeof resolveAuthorizedT3Link>>>,
  executorId: string,
  threadId: string,
  body: { message: string; provider?: string; model?: string; clientActionId?: string },
) {
  const { client } = await devT3Connection(
    deps.prisma,
    createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing),
    actor.tenant.organizationId,
    authorized.env!.instanceId!,
    null,
  )
  const requestKey = body.clientActionId
    ? `${authorized.link.id}/${body.clientActionId}`
    : `${authorized.link.id}/${randomUUID()}`
  await client.send(authorized.link.threadId!, body.message, requestKey)
  await deps.prisma.devThreadLink.updateMany({
    where: { id: authorized.link.id, threadId: authorized.link.threadId, updatedAt: authorized.link.updatedAt },
    data: { updatedAt: new Date() },
  })
  const notice = await recordAgentSteeringNotice(deps.prisma, {
    organizationId: actor.tenant.organizationId,
    teamId: actor.tenant.teamId,
    executorId,
    sessionId: threadId,
    source: 't3',
    steeredByUserId: actor.actor.actorId,
    admittedLinkId: authorized.link.id,
    requestKey,
    message: body.message,
    provider: body.provider,
    model: body.model,
  })
  return { delivered: true, notifiedAgents: notice.notifiedThreads, steeredAt: new Date().toISOString() }
}
