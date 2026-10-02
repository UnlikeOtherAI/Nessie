import type { Prisma, PrismaClient } from '@prisma/client'
import { personalAssistantHomeKey } from '@nessie/schemas'

import { ensureDefaultThread } from './channel-records.js'
import { ensureSystemTeamInTransaction } from './system-teams.js'

export const PERSONAL_ASSISTANT_NAME = 'Personal Assistant'

const PERSONAL_ASSISTANT_SYSTEM_TEAM_NAME = 'Personal Assistant System'

export type PersonalAssistantHomeInput = {
  /** The organisation's Personal Assistant agent, bound to the conversation. */
  agentId: string
  organizationId: string
  /** The real team the conversation is in: one per person per team. */
  teamId: string
  userId: string
}

/**
 * A person's Personal Assistant conversation in one team, created or repaired
 * inside the caller's transaction: the hidden Personal Assistant System team
 * under that team's channel root, the private DM keyed by
 * `personalAssistantHomeKey` with that person as its only member, the agent's
 * binding and the default thread
 * (docs/standards/team-model.md → "The team is the data boundary").
 *
 * The system team's lock is held until the transaction commits, so two ensures
 * for the same team never race on the channel.
 *
 * Bootstrap repairs its own DM: nothing legitimate archives or deletes a system
 * DM (`canModifyChannel` refuses both), so either stamp is collateral — a
 * project deletion took a seed project's channels with it once — and would
 * otherwise hide the one conversation a person has with their assistant.
 *
 * The binding is written directly rather than through `bindAgentToChannel`:
 * that chokepoint refuses every system channel, which is the rule that keeps a
 * second agent out of this DM.
 */
export const ensurePersonalAssistantHomeInTransaction = async (
  tx: Prisma.TransactionClient,
  input: PersonalAssistantHomeInput,
): Promise<{ channelId: string; threadId: string }> => {
  const systemTeam = await ensureSystemTeamInTransaction(tx, {
    lockKey: 'personal_assistant_system_team',
    name: PERSONAL_ASSISTANT_SYSTEM_TEAM_NAME,
    organizationId: input.organizationId,
    teamId: input.teamId,
  })
  const dmKey = personalAssistantHomeKey(input)
  const channelData = {
    archivedAt: null,
    deletedAt: null,
    label: PERSONAL_ASSISTANT_NAME,
    organizationId: input.organizationId,
    projectId: systemTeam.projectId,
    systemChannelType: 'personal_assistant' as const,
    teamId: systemTeam.teamId,
    type: 'dm' as const,
    visibility: 'private' as const,
  }
  const existing = await tx.channel.findUnique({ where: { dmKey }, select: { id: true } })
  const channel = existing
    ? await tx.channel.update({ where: { id: existing.id }, data: channelData, select: { id: true } })
    : await tx.channel.create({
      data: { ...channelData, dmKey, members: { create: { userId: input.userId } } },
      select: { id: true },
    })
  await tx.channelMember.upsert({
    where: { channelId_userId: { channelId: channel.id, userId: input.userId } },
    create: { channelId: channel.id, userId: input.userId },
    update: {},
  })
  await tx.channelMember.deleteMany({
    where: { channelId: channel.id, userId: { not: input.userId } },
  })
  await tx.agentBinding.createMany({
    data: [{ agentId: input.agentId, channelId: channel.id }],
    skipDuplicates: true,
  })
  return { channelId: channel.id, threadId: await ensureDefaultThread(tx, channel.id) }
}

export const ensurePersonalAssistantHome = async (
  prisma: PrismaClient,
  input: PersonalAssistantHomeInput,
): Promise<{ channelId: string; threadId: string }> =>
  prisma.$transaction((tx) => ensurePersonalAssistantHomeInTransaction(tx, input))
