import { randomUUID } from 'node:crypto'
import { assertMailboxWriteAuthority, type MailboxWriteAuthority } from './agent-mailbox-write-authority.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import { agentWorkingInTeamWhere, channelInTeamWhere } from '@nessie/db'
import { agentMailAddress } from '@nessie/agent-mail'
import { ensureSharedChannelRootInTransaction } from './channel-create.js'
import { ensurePersonalAssistantHomeInTransaction } from './personal-assistant-home.js'
import { ensurePrivateAgentHome } from './private-agent-home.js'

export type MailboxRefusal = 'agent_not_found' | 'agent_ineligible_child' | 'not_owner'
  | 'agent_ineligible_external' | 'invalid_sender'
export class AgentMailboxError extends Error {
  constructor(readonly refusal: MailboxRefusal, message: string) {
    super(message)
    this.name = 'AgentMailboxError'
  }
}
export type MailboxAgent = {
  id: string; name: string; organizationId: string | null; systemManaged: boolean
  agentKind: string; visibility: string; executionMode: string; parentAgentId: string | null
  projectId: string | null; teamId: string | null
}
export const assertMailboxEligible = (agent: MailboxAgent): void => {
  if (!agent.organizationId) throw new AgentMailboxError('agent_not_found', 'Agent not found.')
  if (agent.parentAgentId) throw new AgentMailboxError('agent_ineligible_child',
    'Delegated workers use their parent’s authorised mail work and cannot hold a lasting address.')
}
export type EnsureMailboxInput = {
  agentId: string; organizationId: string; teamId: string | null
  /** The deployment's mail domain; the address is `{mailboxId}@agent.{baseDomain}`. */
  baseDomain: string
  /** The person whose read allocated the address. It grants them nothing. */
  createdByUserId: string
  principalUserId?: string | null
}
export type MailboxRecord = {
  id: string; agentId: string; teamId: string; principalUserId: string | null
  enabled: boolean; canSend: boolean; canManage?: boolean; address: string; channelId: string
  status: string; statusReason: string | null; sendPolicy: string; displayName: string | null
  incomingInstructions: string | null; domain: string; createdAt: Date
}
export const MAILBOX_SELECT = {
  id: true, agentId: true, teamId: true, principalUserId: true, enabled: true, canSend: true,
  address: true, channelId: true, status: true, statusReason: true, sendPolicy: true,
  displayName: true, incomingInstructions: true, createdAt: true,
} satisfies Prisma.AgentMailboxSelect
export const mailboxRecord = <T extends Omit<MailboxRecord, 'domain'>>(row: T): T & { domain: string } =>
  ({ ...row, domain: row.address.slice(row.address.lastIndexOf('@') + 1) })

const activeMailboxWhere = (input: { agentId: string; organizationId: string; teamId: string;
  principalUserId: string | null }) => ({
  agentId: input.agentId, organizationId: input.organizationId, teamId: input.teamId,
  principalUserId: input.principalUserId, retiredAt: null, deletedAt: null,
})

/** The private room a mailbox's run reports and send reviews live in. */
const ensureMailboxRoom = async (
  tx: Prisma.TransactionClient,
  agent: { id: string; name: string; agentKind: string; visibility: string; executionMode: string;
    ownerUserId: string | null },
  input: { organizationId: string; teamId: string; principalUserId: string | null; address: string },
): Promise<string> => {
  if (agent.executionMode === 'external_mcp') {
    const home = input.principalUserId ? await tx.channel.findFirst({ where: {
      organizationId: input.organizationId, deletedAt: null, archivedAt: null,
      systemChannelType: 'external_agent', type: 'dm', visibility: 'private',
      ...channelInTeamWhere(input.teamId), members: { some: { userId: input.principalUserId } },
      agentBindings: { some: { agentId: agent.id } },
    }, select: { id: true } }) : null
    if (!home) throw new AgentMailboxError('agent_ineligible_external',
      'Connect this agent’s external account in this team before using its email.')
    return home.id
  }
  if (agent.agentKind === 'personal_assistant') {
    if (!input.principalUserId) throw new AgentMailboxError('not_owner', 'A Personal Assistant needs its person.')
    return (await ensurePersonalAssistantHomeInTransaction(tx, {
      agentId: agent.id, organizationId: input.organizationId, teamId: input.teamId, userId: input.principalUserId,
    })).channelId
  }
  if (agent.visibility === 'private') {
    if (!agent.ownerUserId || agent.ownerUserId !== input.principalUserId) {
      throw new AgentMailboxError('not_owner', 'Only the private agent’s owner can use its mailbox.')
    }
    return ensurePrivateAgentHome(tx, { agentId: agent.id, label: agent.name,
      organizationId: input.organizationId, teamId: input.teamId, ownerUserId: agent.ownerUserId })
  }
  // A shared agent's room starts without members: the person who turns
  // receiving or sending on joins it then (`updateAgentMailbox`).
  const scope = await ensureSharedChannelRootInTransaction(tx, {
    organizationId: input.organizationId, teamId: input.teamId,
  })
  const channel = await tx.channel.create({ data: {
    description: 'Run reports and the human conversation about this mailbox.',
    label: `${agent.name} — ${input.address}`, organizationId: input.organizationId, ...scope,
    slug: `mail-${input.address.replace(/[^a-z0-9]+/g, '-')}`, systemChannelType: 'agent_email',
    visibility: 'private',
  }, select: { id: true } })
  await tx.thread.create({ data: { agentId: null, channelId: channel.id, title: 'Mailbox' } })
  await tx.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
  return channel.id
}

/**
 * Every agent a person can use has an address. It is allocated the first time
 * somebody entitled to the agent reads its mailbox, keyed by the mailbox's own
 * id, and starts with receiving and sending off: a new address is a routing
 * record, not a grant, so nothing reaches the agent until somebody who manages
 * it turns receiving on. Idempotent under concurrency — one lock per
 * (agent, team, person) key, then a re-read.
 */
export const ensureAgentMailbox = async (
  prisma: PrismaClient, input: EnsureMailboxInput, authority: MailboxWriteAuthority = {},
): Promise<MailboxRecord & { allocated: boolean }> => {
  if (!input.teamId) throw new AgentMailboxError('agent_not_found', 'Select a team first.')
  const teamId = input.teamId
  const principalUserId = input.principalUserId ?? null
  const key = { agentId: input.agentId, organizationId: input.organizationId, teamId, principalUserId }
  const existing = await prisma.agentMailbox.findFirst({ where: activeMailboxWhere(key), select: MAILBOX_SELECT })
  if (existing) return { ...mailboxRecord(existing), allocated: false }
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${
      `agent-mail:${input.agentId}:${teamId}:${principalUserId ?? ''}`}, 0))`
    const raced = await tx.agentMailbox.findFirst({ where: activeMailboxWhere(key), select: MAILBOX_SELECT })
    if (raced) return { ...mailboxRecord(raced), allocated: false }
    if (!await assertMailboxWriteAuthority(tx, { organizationId: input.organizationId, teamId,
      agentId: input.agentId, principalUserId, createdByUserId: input.createdByUserId }, authority, 'read')) {
      throw new AgentMailboxError('not_owner', 'Agent not found.')
    }
    const agent = await tx.agent.findFirst({ where: { id: input.agentId, organizationId: input.organizationId,
      deletedAt: null, AND: [agentWorkingInTeamWhere(teamId)] } })
    if (!agent) throw new AgentMailboxError('agent_not_found', 'Agent not found.')
    assertMailboxEligible(agent)
    const id = randomUUID()
    const address = agentMailAddress(id, input.baseDomain)
    const channelId = await ensureMailboxRoom(tx, agent, { organizationId: input.organizationId, teamId,
      principalUserId, address })
    return { ...mailboxRecord(await tx.agentMailbox.create({ data: {
      id, address, agentId: agent.id, teamId, principalUserId, channelId, enabled: false, canSend: false,
      sendPolicy: 'approval', createdByUserId: input.createdByUserId, organizationId: input.organizationId,
    }, select: MAILBOX_SELECT })), allocated: true }
  })
}

export const loadAgentMailbox = async (
  prisma: PrismaClient,
  input: { agentId: string; organizationId: string; teamId: string | null; principalUserId?: string | null },
): Promise<MailboxRecord | null> => {
  if (!input.teamId) return null
  const row = await prisma.agentMailbox.findFirst({ where: activeMailboxWhere({ ...input, teamId: input.teamId,
    principalUserId: input.principalUserId ?? null }), select: MAILBOX_SELECT })
  return row ? mailboxRecord(row) : null
}
export type UpdateMailboxInput = {
  mailboxId: string; organizationId: string; teamId: string | null
  enabled?: boolean; canSend?: boolean; sendPolicy?: 'approval' | 'auto_reply' | 'auto'; displayName?: string | null
  incomingInstructions?: string | null
  inferenceOrigin?: Prisma.InputJsonValue
  /** The person making the change; turning mail on puts them in the mailbox's room. */
  actorUserId?: string
}
export const updateAgentMailbox = async (
  prisma: PrismaClient, input: UpdateMailboxInput, authority: MailboxWriteAuthority = {},
): Promise<MailboxRecord | null> => {
  if (!input.teamId) return null
  const teamId = input.teamId
  return prisma.$transaction(async (tx) => {
    const where = { id: input.mailboxId, organizationId: input.organizationId,
      teamId, retiredAt: null, deletedAt: null }
    await tx.$queryRaw`SELECT id FROM agent_mailboxes WHERE id = ${input.mailboxId}::uuid
      AND organization_id = ${input.organizationId}::uuid AND team_id = ${input.teamId}::uuid FOR UPDATE`
    const mailbox = await tx.agentMailbox.findFirst({ where: { id: input.mailboxId,
      organizationId: input.organizationId, teamId },
      select: { agentId: true, principalUserId: true, channelId: true, agent: { select: { agentKind: true } },
        channel: { select: { systemChannelType: true } } } })
    if (!mailbox || !await assertMailboxWriteAuthority(tx, { ...mailbox,
      organizationId: input.organizationId, teamId, consentOrigin: input.inferenceOrigin }, authority)) return null

    if (input.canSend === true && input.enabled !== true) {
      const current = await tx.agentMailbox.findFirst({ where, select: { enabled: true } })
      if (!current?.enabled || input.enabled === false) {
        throw new AgentMailboxError('not_owner', 'Turn on receiving email before allowing sends.')
      }
    }
    const instructions = input.incomingInstructions === undefined ? undefined
      : input.incomingInstructions?.trim() || null
    const changed = await tx.agentMailbox.updateMany({ where, data: {
      ...((input.enabled === true || input.canSend === true) && input.inferenceOrigin
        ? { inferenceOrigin: input.inferenceOrigin } : {}),
      ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
      ...(input.enabled === false ? { canSend: false } : input.canSend !== undefined ? { canSend: input.canSend } : {}),
      ...(input.sendPolicy ? { sendPolicy: input.sendPolicy } : {}),
      ...(input.displayName !== undefined && mailbox.agent.agentKind !== 'personal_assistant'
        ? { displayName: input.displayName } : {}),
      ...(instructions !== undefined ? { incomingInstructions: instructions } : {}),
    } })
    if (!changed.count) return null
    if ((input.enabled === true || input.canSend === true) && input.actorUserId
      && mailbox.channel.systemChannelType === 'agent_email') {
      await tx.channelMember.upsert({
        where: { channelId_userId: { channelId: mailbox.channelId, userId: input.actorUserId } },
        create: { channelId: mailbox.channelId, userId: input.actorUserId }, update: {},
      })
    }
    if (input.enabled === false || input.canSend === false) await tx.emailMessage.updateMany({
      where: { mailboxId: input.mailboxId, organizationId: input.organizationId, direction: 'outbound',
        OR: [{ deliveryState: 'queued' }, { deliveryState: null }] },
      data: { deliveryState: 'cancelled' },
    })
    const row = await tx.agentMailbox.findFirst({ where, select: MAILBOX_SELECT })
    return row ? mailboxRecord(row) : null
  })
}
export const retireAgentMailbox = async (
  prisma: PrismaClient, input: { mailboxId: string; organizationId: string; teamId: string | null },
  authority: MailboxWriteAuthority = {},
): Promise<boolean> => {
  if (!input.teamId) return false
  const teamId = input.teamId
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM agent_mailboxes WHERE id = ${input.mailboxId}::uuid
      AND organization_id = ${input.organizationId}::uuid AND team_id = ${input.teamId}::uuid FOR UPDATE`
    const mailbox = await tx.agentMailbox.findFirst({ where: { id: input.mailboxId,
      organizationId: input.organizationId, teamId },
      select: { agentId: true, principalUserId: true, agent: { select: { agentKind: true } } } })
    if (!mailbox || !await assertMailboxWriteAuthority(tx, { ...mailbox,
      organizationId: input.organizationId, teamId }, authority)) return false

    const changed = await tx.agentMailbox.updateMany({
      where: { id: input.mailboxId, organizationId: input.organizationId, teamId, retiredAt: null },
      data: { retiredAt: new Date(), enabled: false, canSend: false,
        status: 'suspended', statusReason: 'Mailbox retired.' },
    })
    if (changed.count) await tx.emailMessage.updateMany({
      where: { mailboxId: input.mailboxId, organizationId: input.organizationId, direction: 'outbound',
        OR: [{ deliveryState: 'queued' }, { deliveryState: null }] },
      data: { deliveryState: 'cancelled' },
    })
    return Boolean(changed.count)
  })
}

export const resolveMailboxByAddress = async (prisma: PrismaClient, address: string) =>
  prisma.agentMailbox.findFirst({ where: { address: address.toLowerCase(), deletedAt: null,
    retiredAt: null, status: 'active', enabled: true, agent: { deletedAt: null } },
  select: { id: true, organizationId: true, agentId: true, channelId: true, address: true,
    teamId: true, principalUserId: true, enabled: true, canSend: true, sendPolicy: true,
    inferenceOrigin: true, createdByUserId: true } })
