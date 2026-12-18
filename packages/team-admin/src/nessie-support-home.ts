import type { Prisma } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import {
  NESSIE_SUPPORT_AGENT_SLUG,
  NESSIE_SUPPORT_NAME,
  NESSIE_SUPPORT_RELAY_TOPIC,
  NessieSupportRelayJobPayloadSchema,
  nessieSupportHomeKey,
  type NessieSupportRelayJobPayload,
} from '@nessie/schemas'

import { ensureDefaultThread } from './channel-records.js'
import { ensureSystemTeamInTransaction } from './system-teams.js'

const NESSIE_SUPPORT_SYSTEM_TEAM_NAME = 'Nessie Support System'

/*
 * A person's Nessie Support direct message in one team
 * (docs/standards/nessie-support.md). It exists only once they have sent a
 * report, so it is never bootstrapped ahead of one. It is shaped like the
 * Personal Assistant's home: a hidden system team under the team's channel
 * root, a private DM with the person as its only member, and the default
 * thread. The organisation's "Nessie Support" agent authors the support
 * team's replies; it has no binding, runs no inference and is never woken.
 */

/** The organisation's Nessie Support author, created on first use. */
export const ensureNessieSupportAgentInTransaction = async (
  tx: Prisma.TransactionClient,
  organizationId: string,
): Promise<string> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${organizationId}), hashtext('nessie_support_agent'))`
  const key = { organizationId, systemSlug: NESSIE_SUPPORT_AGENT_SLUG }
  const existing = await tx.agent.findUnique({ where: { organizationId_systemSlug: key }, select: { id: true } })
  if (existing) return existing.id
  return (await tx.agent.create({ data: {
    ...key,
    // A system agent that acts as nobody: shared surface, no delegation
    // (`agents_system_managed_invariants_chk`). Entitlement hides it by slug.
    agentKind: 'shared',
    delegationMode: 'none',
    // An external agent runs no inference here; with no binding nothing wakes it.
    executionMode: 'external_mcp',
    name: NESSIE_SUPPORT_NAME,
    role: 'assistant',
    surfacePolicy: 'shared',
    systemManaged: true,
  }, select: { id: true } })).id
}

export type NessieSupportHome = { agentId: string; channelId: string; threadId: string }

/**
 * Create or repair one person's Nessie Support DM in one team, inside the
 * caller's transaction, and return it with the organisation's support author.
 */
export const ensureNessieSupportHomeInTransaction = async (
  tx: Prisma.TransactionClient,
  input: { organizationId: string; teamId: string; userId: string },
): Promise<NessieSupportHome> => {
  const systemTeam = await ensureSystemTeamInTransaction(tx, {
    lockKey: 'nessie_support_system_team',
    name: NESSIE_SUPPORT_SYSTEM_TEAM_NAME,
    organizationId: input.organizationId,
    teamId: input.teamId,
  })
  const agentId = await ensureNessieSupportAgentInTransaction(tx, input.organizationId)
  const dmKey = nessieSupportHomeKey(input)
  const channelData = {
    archivedAt: null,
    deletedAt: null,
    label: NESSIE_SUPPORT_NAME,
    organizationId: input.organizationId,
    projectId: systemTeam.projectId,
    systemChannelType: 'nessie_support' as const,
    teamId: systemTeam.teamId,
    type: 'dm' as const,
    visibility: 'private' as const,
  }
  const channel = await tx.channel.upsert({
    where: { dmKey },
    create: { ...channelData, dmKey, members: { create: { userId: input.userId } } },
    update: channelData,
    select: { id: true },
  })
  await tx.channelMember.upsert({
    where: { channelId_userId: { channelId: channel.id, userId: input.userId } },
    create: { channelId: channel.id, userId: input.userId },
    update: {},
  })
  await tx.channelMember.deleteMany({ where: { channelId: channel.id, userId: { not: input.userId } } })
  return { agentId, channelId: channel.id, threadId: await ensureDefaultThread(tx, channel.id) }
}

/**
 * File a reporter's message in their Nessie Support DM with the support team,
 * in the transaction that wrote it. Any other channel's message is ignored, so
 * a message writer calls this for every person-authored message it commits.
 */
export const enqueueNessieSupportRelayInTransaction = async (
  tx: Prisma.TransactionClient,
  systemChannelType: string | null | undefined,
  payload: NessieSupportRelayJobPayload,
): Promise<void> => {
  if (systemChannelType !== 'nessie_support') return
  await enqueueQueueJob(tx, {
    topic: NESSIE_SUPPORT_RELAY_TOPIC,
    idempotencyKey: `nessie-support-relay:${payload.messageId}`,
    payload: NessieSupportRelayJobPayloadSchema.parse(payload),
    maxAttempts: 8,
  })
}
