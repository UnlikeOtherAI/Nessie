import { assertMailboxWriteAuthority, type MailboxWriteAuthority } from './agent-mailbox-write-authority.js'
import { Prisma, type PrismaClient, type AgentMailbox } from '@prisma/client'
import { agentWorkingInTeamWhere, channelInTeamWhere } from '@nessie/db'
import { buildAddress, normalizeDomain, validateLocalPart, localPartRejectionMessage } from '@nessie/agent-mail'
import { ensureSharedChannelRootInTransaction } from './channel-create.js'
import { ensurePersonalAssistantHomeInTransaction } from './personal-assistant-home.js'
import { ensurePrivateAgentHome } from './private-agent-home.js'

export type MailboxRefusal = 'agent_not_found' | 'agent_ineligible_child' | 'already_has_mailbox'
  | 'address_taken' | 'invalid_local_part' | 'domain_not_verified' | 'not_owner'
  | 'agent_ineligible_system' | 'agent_ineligible_private' | 'agent_ineligible_external'
export class AgentMailboxError extends Error {
  constructor(readonly refusal: MailboxRefusal, message: string, readonly suggestions: string[] = []) {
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
export type CreateMailboxInput = {
  agentId: string; organizationId: string; teamId: string | null; localPart: string
  domainId?: string | null; defaultDomain: string; displayName?: string | null; createdByUserId: string
  principalUserId?: string | null
  inferenceOrigin?: Prisma.InputJsonValue
  personalAssignment?: { principalRef: string; baseLabel: string }
}
export type MailboxRecord = {
  id: string; agentId: string; teamId: string; principalUserId: string | null
  enabled: boolean; canSend: boolean; canManage?: boolean; address: string; channelId: string
  status: string; statusReason: string | null; sendPolicy: string; displayName: string | null
  domain: string; createdAt: Date
}
export const MAILBOX_SELECT = {
  id: true, agentId: true, teamId: true, principalUserId: true, enabled: true, canSend: true,
  address: true, channelId: true, status: true, statusReason: true, sendPolicy: true,
  displayName: true, createdAt: true,
} satisfies Prisma.AgentMailboxSelect
export const mailboxRecord = <T extends Omit<MailboxRecord, 'domain'>>(row: T): T & { domain: string } =>
  ({ ...row, domain: row.address.slice(row.address.lastIndexOf('@') + 1) })

/** Stable ASCII mail labels; this transforms names, never interprets message intent. */
export const mailboxLabelFromName = (name: string, separator = '-'): string => name.normalize('NFKD')
  .replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, separator)
  .replace(/^[.-]+|[.-]+$/g, '')

export const personalAssistantLocalPart = (baseLabel: string, collision: number): string =>
  `${baseLabel}${collision === 1 ? '' : `.${collision}`}.pa`

const nextPersonalAssistantCollision = async (
  prisma: Pick<PrismaClient, 'personalAssistantMailAssignment' | 'agentMailbox'>,
  input: { organizationId: string; baseLabel: string },
): Promise<number> => {
  const [assignments, mailboxes] = await Promise.all([
    prisma.personalAssistantMailAssignment.findMany({ where: { organizationId: input.organizationId },
      select: { baseLabel: true, collision: true } }),
    prisma.agentMailbox.findMany({ where: { organizationId: input.organizationId }, select: { address: true } }),
  ])
  const reserved = new Set([
    ...assignments.map((row) => personalAssistantLocalPart(row.baseLabel, row.collision)),
    ...mailboxes.map((row) => row.address.slice(0, row.address.lastIndexOf('@'))),
  ])
  let collision = Math.max(0, ...assignments.filter((row) => row.baseLabel === input.baseLabel)
    .map((row) => row.collision)) + 1
  while (reserved.has(personalAssistantLocalPart(input.baseLabel, collision))) collision += 1
  return collision
}

export const previewPersonalAssistantLocalPart = async (
  prisma: PrismaClient,
  input: { organizationId: string; principalRef: string; baseLabel: string },
): Promise<string> => {
  const existing = await prisma.personalAssistantMailAssignment.findUnique({
    where: { organizationId_principalRef: {
      organizationId: input.organizationId, principalRef: input.principalRef,
    } },
  })
  if (existing) return personalAssistantLocalPart(existing.baseLabel, existing.collision)
  return personalAssistantLocalPart(input.baseLabel, await nextPersonalAssistantCollision(prisma, input))
}

export const createAgentMailbox = async (
  prisma: PrismaClient, input: CreateMailboxInput, authority: MailboxWriteAuthority = {},
): Promise<MailboxRecord> => {
  if (!input.teamId) throw new AgentMailboxError('agent_not_found', 'Select a team first.')
  let agent = await prisma.agent.findFirst({
    where: { id: input.agentId, organizationId: input.organizationId, deletedAt: null,
      AND: [agentWorkingInTeamWhere(input.teamId)] },
  })
  if (!agent) throw new AgentMailboxError('agent_not_found', 'Agent not found.')
  assertMailboxEligible(agent)
  if ((agent.agentKind === 'personal_assistant' || agent.executionMode === 'external_mcp')
    && input.principalUserId !== input.createdByUserId) {
    throw new AgentMailboxError('not_owner', 'A personal mailbox can only be enabled by its own person.')
  }
  const domainName = normalizeDomain(input.defaultDomain)
  if (domainName.length > 253) throw new AgentMailboxError('invalid_local_part', 'The address domain is too long.')
  try {
    return await prisma.$transaction(async (tx) => {
      if (!await assertMailboxWriteAuthority(tx, { organizationId: input.organizationId,
        teamId: input.teamId!, agentId: input.agentId, principalUserId: input.principalUserId ?? null,
        createdByUserId: input.createdByUserId, consentOrigin: input.inferenceOrigin }, authority)) {
        throw new AgentMailboxError('not_owner', 'Agent not found.')
      }
      agent = await tx.agent.findFirst({ where: { id: input.agentId, organizationId: input.organizationId,
        deletedAt: null, AND: [agentWorkingInTeamWhere(input.teamId!)] } })
      if (!agent) throw new AgentMailboxError('agent_not_found', 'Agent not found.')
      assertMailboxEligible(agent)
      // Serializes PA numbers and address suffix selection inside one organisation.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`agent-mail:${input.organizationId}`}, 0))`
      let localPart = input.localPart
      if (input.personalAssignment) {
        const { principalRef, baseLabel } = input.personalAssignment
        let assignment = await tx.personalAssistantMailAssignment.findUnique({
          where: { organizationId_principalRef: { organizationId: input.organizationId, principalRef } },
        })
        if (!assignment) {
          const collision = await nextPersonalAssistantCollision(tx, {
            organizationId: input.organizationId, baseLabel,
          })
          assignment = await tx.personalAssistantMailAssignment.create({
            data: { organizationId: input.organizationId, principalRef, baseLabel,
              collision },
          })
        }
        localPart = personalAssistantLocalPart(assignment.baseLabel, assignment.collision)
      }
      const validated = validateLocalPart(localPart)
      if (!validated.ok) throw new AgentMailboxError('invalid_local_part', localPartRejectionMessage(validated.reason))
      const address = buildAddress(validated.localPart, domainName)
      if (address.length > 254) throw new AgentMailboxError('invalid_local_part', 'The email address is too long.')
      const existing = await tx.agentMailbox.findFirst({
        where: { agentId: agent.id, teamId: input.teamId!, principalUserId: input.principalUserId ?? null },
      })
      if (existing) throw new AgentMailboxError('already_has_mailbox', 'This mailbox already has an address.')
      if (await tx.agentMailbox.count({ where: { address } })) {
        throw new AgentMailboxError('address_taken', 'This address is already reserved. Choose another address label.')
      }
      let channelId: string
      if (agent.executionMode === 'external_mcp') {
        const home = input.principalUserId ? await tx.channel.findFirst({ where: {
          organizationId: input.organizationId, deletedAt: null, archivedAt: null,
          systemChannelType: 'external_agent', type: 'dm', visibility: 'private',
          ...channelInTeamWhere(input.teamId!), members: { some: { userId: input.principalUserId } },
          agentBindings: { some: { agentId: agent.id } },
        }, select: { id: true } }) : null
        if (!home) throw new AgentMailboxError('agent_ineligible_external',
          'Connect this agent’s external account in this team before enabling its email.')
        channelId = home.id
      } else if (agent.agentKind === 'personal_assistant') {
        if (!input.principalUserId) throw new AgentMailboxError('not_owner', 'A Personal Assistant needs its person.')
        channelId = (await ensurePersonalAssistantHomeInTransaction(tx, {
          agentId: agent.id, organizationId: input.organizationId, teamId: input.teamId!, userId: input.principalUserId,
        })).channelId
      } else if (agent.visibility === 'private') {
        if (!agent.ownerUserId || agent.ownerUserId !== input.principalUserId) {
          throw new AgentMailboxError('not_owner', 'Only the private agent’s owner can allocate its mailbox.')
        }
        channelId = await ensurePrivateAgentHome(tx, { agentId: agent.id, label: agent.name,
          organizationId: input.organizationId, teamId: input.teamId!, ownerUserId: agent.ownerUserId })
      } else {
        const scope = await ensureSharedChannelRootInTransaction(tx, {
          organizationId: input.organizationId, teamId: input.teamId!,
        })
        const channel = await tx.channel.create({ data: {
          description: 'Run reports and the human conversation about this mailbox.',
          label: `${agent.name} — ${address}`, organizationId: input.organizationId, ...scope,
          slug: `mail-${address.replace(/[^a-z0-9]+/g, '-')}`, systemChannelType: 'agent_email',
          visibility: 'private', members: { create: { userId: input.createdByUserId } },
        }, select: { id: true } })
        channelId = channel.id
        await tx.thread.create({ data: { agentId: null, channelId, title: 'Mailbox' } })
        await tx.agentBinding.create({ data: { agentId: agent.id, channelId } })
      }
      return mailboxRecord(await tx.agentMailbox.create({ data: {
        address, agentId: agent.id, teamId: input.teamId!, principalUserId: input.principalUserId ?? null,
        channelId, enabled: true, canSend: false, sendPolicy: 'approval', createdByUserId: input.createdByUserId,
        inferenceOrigin: input.inferenceOrigin,
        // PA profile display names are resolved at read/send time; only routing identity is durable.
        displayName: agent.agentKind === 'personal_assistant' ? null : input.displayName ?? agent.name,
        organizationId: input.organizationId,
      }, select: MAILBOX_SELECT }))
    })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new AgentMailboxError('address_taken', 'This address or mailbox was allocated concurrently. Refresh and try again.')
    }
    throw error
  }
}

export const loadAgentMailbox = async (
  prisma: PrismaClient,
  input: { agentId: string; organizationId: string; teamId: string | null; principalUserId?: string | null },
  prepared?: AgentMailbox | null,
): Promise<MailboxRecord | null> => {
  if (!input.teamId) return null
  const supplied = prepared && prepared.agentId === input.agentId && prepared.organizationId === input.organizationId
    && prepared.teamId === input.teamId && prepared.principalUserId === (input.principalUserId ?? null)
    && !prepared.retiredAt && !prepared.deletedAt ? prepared : null
  const row = prepared !== undefined ? supplied : await prisma.agentMailbox.findFirst({ where: {
    agentId: input.agentId, organizationId: input.organizationId, teamId: input.teamId,
    principalUserId: input.principalUserId ?? null, retiredAt: null, deletedAt: null,
  }, select: MAILBOX_SELECT })
  return row ? mailboxRecord(row) : null
}
export type UpdateMailboxInput = {
  mailboxId: string; organizationId: string; teamId: string | null
  enabled?: boolean; canSend?: boolean; sendPolicy?: 'approval' | 'auto_reply' | 'auto'; displayName?: string | null
  inferenceOrigin?: Prisma.InputJsonValue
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
      select: { agentId: true, principalUserId: true, agent: { select: { agentKind: true } } } })
    if (!mailbox || !await assertMailboxWriteAuthority(tx, { ...mailbox,
      organizationId: input.organizationId, teamId, consentOrigin: input.inferenceOrigin }, authority)) return null

    if (input.canSend === true && input.enabled !== true) {
      const current = await tx.agentMailbox.findFirst({ where, select: { enabled: true } })
      if (!current?.enabled || input.enabled === false) {
        throw new AgentMailboxError('not_owner', 'Enable email before allowing sends.')
      }
    }
    const changed = await tx.agentMailbox.updateMany({ where, data: {
      ...((input.enabled === true || input.canSend === true) && input.inferenceOrigin
        ? { inferenceOrigin: input.inferenceOrigin } : {}),
      ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
      ...(input.enabled === false ? { canSend: false } : input.canSend !== undefined ? { canSend: input.canSend } : {}),
      ...(input.sendPolicy ? { sendPolicy: input.sendPolicy } : {}),
      ...(input.displayName !== undefined && mailbox.agent.agentKind !== 'personal_assistant'
        ? { displayName: input.displayName } : {}),
    } })
    if (!changed.count) return null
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
