import type { Prisma, PrismaClient } from '@prisma/client'
import { channelInTeamWhere } from '@nessie/db'
import { readRepositorySource, repositoryVerified, type RepositorySource } from '@nessie/schemas'
import { TriggerConfigRefusalError } from './trigger-config-refusal.js'
import { isJsonRecord, mapTriggerRecord } from './trigger-core.js'

const refuse = (reason: string): never => {
  throw new TriggerConfigRefusalError([{ path: 'repository', reason }])
}

export const repositoryDestinationLive = async (db: Prisma.TransactionClient, source: RepositorySource,
  agentId: string | null, channelId: string | null): Promise<boolean> => Boolean(agentId && channelId
  && await db.agentBinding.count({ where: { agentId, channelId,
    agent: { OR: [{ teamId: source.teamId }, { teamId: null }] }, channel: {
    AND: [channelInTeamWhere(source.teamId, null)], projectId: source.projectId,
    deletedAt: null, archivedAt: null, project: { archivedAt: null, deletedAt: null },
  } } })
  && await db.task.count({ where: { id: source.ticketId, projectId: source.projectId, archivedAt: null } }))

export const updateRepositoryTrigger = async (
  db: PrismaClient,
  current: { id: string; config: unknown; agentId: string | null; targetChannelId: string | null; status: string },
  input: { enabled?: boolean; status?: string; name?: string | null; description?: string | null },
  teamId: string | undefined,
) => {
  const source = readRepositorySource(current.config)
  if (!source || !isJsonRecord(current.config) || teamId !== source.teamId) return null
  const enabled = input.enabled ?? (input.status === 'active' ? true : input.status === 'paused' ? false : undefined)
  if (Object.entries(input).some(([key, value]) => value !== undefined
    && !['triggerId', 'enabled', 'status', 'name', 'description'].includes(key))
    || input.status && input.status !== (enabled ? 'active' : 'paused')) {
    refuse('Use the project conversation to repair or rotate this repository sender.')
  }
  if (enabled && (!repositoryVerified(source) || !['paused', 'active'].includes(current.status)
    || !await repositoryDestinationLive(db, source, current.agentId, current.targetChannelId))) {
    refuse('Verify the signed delivery and the project ticket before enabling this trigger.')
  }
  const config = current.config as Prisma.InputJsonObject
  const saved = await db.agentTrigger.updateMany({ where: {
    id: current.id, config: { equals: config }, status: { in: ['paused', 'active'] }, retiredAt: null,
    scopeProjectId: source.projectId, agentId: current.agentId, targetChannelId: current.targetChannelId,
  }, data: { enabled, name: input.name, description: input.description,
    ...(enabled !== undefined ? { status: enabled ? 'active' : 'paused' } : {}),
    ...(enabled ? { config: { ...config, repositorySource: { ...source, testing: false } } } : {}),
  } })
  if (!saved.count) return null
  return mapTriggerRecord(await db.agentTrigger.findUniqueOrThrow({ where: { id: current.id } }))
}
