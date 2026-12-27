import { consumeActorHumanAuthority, consumePrivateTicketOwnerGrant, liveEntitlementsMatchReader,
  type PrivateTicketOwnerGrant } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { Prisma, PrismaClient } from '@prisma/client'
import { APPROVAL_ACTIONS, type ApprovalCardPlacement, type ApprovalGateMetadata } from '@nessie/schemas'

import { TeamHomeUnavailableError } from './channel-create.js'
import {
  ensurePersonalAssistantHome,
  ensurePersonalAssistantHomeInTransaction,
  type PersonalAssistantHomeInput,
} from './personal-assistant-home.js'
import { createSystemAuthoredMessage } from './system-authored-message.js'
import { consumeTeamMembershipSnapshot, type PreparedTeamMembershipSnapshot } from './team-membership-snapshot.js'

type TransactionClient = PrismaClient | Prisma.TransactionClient

/**
 * An approval is answered in a conversation, and in no other kind of place.
 *
 * There is no approvals page behind this. The card written here is the whole
 * surface, which is why every path that opens an approval writes one and why
 * this module — rather than each caller — decides where it goes.
 *
 * **The originating thread is already the requester's thread.** A sub-agent run
 * (`worker/src/run/subtask-tools.ts`) and a peer delegation
 * (`worker/src/run/pa-tools/peer-delegation.ts`) are both created on their
 * parent's `threadId` rather than in a conversation of their own, so a card
 * posted to the run's thread surfaces in the conversation where a person made
 * the original ask. Nothing walks a delegation chain because nothing has to.
 *
 * **Some approvers cannot see that thread.** An owner-gated proposal
 * (`requiredApproverRole: 'owner'`) is raised in whatever channel the agent was
 * working in, and an organisation owner is not automatically a member of it; a
 * paired MCP credential has no channel at all. Those approvers get the same
 * card in their own Personal Assistant conversation. Without this they would
 * have nowhere to answer and the request would expire unseen — the failure
 * `worker/src/run/pa-tools/todos.ts` already records against the old page.
 *
 * **The team is the boundary.** An approval belongs to the team its run is in,
 * so a copy reaches only an approver who is a member of that team, in their
 * assistant conversation in that team — created for them if they have not
 * opened it there yet. An approver outside the team gets no copy; the card in
 * the run's own room is still where the team answers it
 * (docs/standards/team-model.md → "The team is the data boundary").
 */

export type ApprovalCardTarget = {
  /** Carried so the caller can announce the card on that channel's scopes. */
  channelId: string
  placement: ApprovalCardPlacement
  systemChannelType: string | null
  threadId: string
  /** The approver this copy is for; null for the copy everyone in the room sees. */
  userId: string | null
}

const canReadChannel = async (
  tx: TransactionClient,
  input: { channelId: string; userId: string },
): Promise<boolean> => {
  const channel = await tx.channel.findFirst({
    select: {
      members: { select: { id: true }, take: 1, where: { userId: input.userId } },
      visibility: true,
    },
    where: { id: input.channelId },
  })
  return Boolean(channel && (channel.visibility === 'public' || channel.members.length > 0))
}

/** The approvers who are active members of the approval's team. */
const approversInTeam = async (
  tx: TransactionClient,
  input: { approverUserIds: string[]; organizationId: string; teamId: string;
    approverSelf?: AuthorizedActionContext
    ownerGrant?: PrivateTicketOwnerGrant
    preparedAudience?: PreparedTeamMembershipSnapshot },
): Promise<Set<string>> => {
  if (input.approverUserIds.length === 0) return new Set()
  const organization = await tx.organization.findUnique({ where: { id: input.organizationId },
    select: { externalOrgId: true } })
  if (!organization) return new Set()
  if (organization.externalOrgId) {
    // A paired operator can ask only the same signed-in person on the
    // selected team. Reuse their live admission without reading a roster.
    const actor = input.approverSelf
    if (actor) {
      const { actorId } = actor.actor
      if (actor.actor.actorType !== 'user' || actor.tenant.teamId !== input.teamId
        || actor.tenant.organizationId !== input.organizationId || input.approverUserIds.length !== 1
        || input.approverUserIds[0] !== actorId) return new Set()
      const current = await consumeActorHumanAuthority(tx, actor)
      if (current.status !== 'allowed' || current.entitlements.kind !== 'uoa'
        || !liveEntitlementsMatchReader(current.entitlements, input.organizationId, actorId, input.teamId)) {
        return new Set()
      }
      return new Set([actorId])
    }
    if (input.ownerGrant && input.approverUserIds.length === 1) {
      const ownerUserId = input.approverUserIds[0]!
      const decision = await consumePrivateTicketOwnerGrant(tx, input.ownerGrant,
        { ownerUserId, organizationId: input.organizationId, teamId: input.teamId })
      if (decision.status !== 'allowed' || decision.entitlements.kind !== 'uoa'
        || !decision.entitlements.teamIds.includes(input.teamId)) throw new Error('Computer owner unavailable.')
      return new Set([ownerUserId])
    }
    if (!input.preparedAudience) return new Set()
    const members = await consumeTeamMembershipSnapshot(tx, input.preparedAudience, input)
    const candidates = new Set(input.approverUserIds)
    return new Set(members.filter(member => candidates.has(member.userId)).map(member => member.userId))
  }
  const members = await tx.teamMember.findMany({
    select: { userId: true },
    where: {
      teamId: input.teamId,
      userId: { in: input.approverUserIds },
      user: {
        organizationMembers: { some: { deactivatedAt: null, organizationId: input.organizationId } },
      },
    },
  })
  return new Set(members.flatMap((member) => member.userId ? [member.userId] : []))
}

const ensureAssistantHome = (
  tx: TransactionClient,
  input: PersonalAssistantHomeInput,
): Promise<{ channelId: string; threadId: string }> =>
  '$transaction' in tx
    ? ensurePersonalAssistantHome(tx, input)
    : ensurePersonalAssistantHomeInTransaction(tx, input)

const personalAssistantTarget = async (
  tx: TransactionClient,
  input: { agentId: string; organizationId: string; teamId: string; userId: string },
): Promise<Omit<ApprovalCardTarget, 'placement' | 'userId'> | null> => {
  try {
    const home = await ensureAssistantHome(tx, input)
    return { ...home, systemChannelType: 'personal_assistant' }
  } catch (error) {
    // A team that is not a real team of the organisation has no homes; the
    // card in the run's own room is still there.
    if (error instanceof TeamHomeUnavailableError) return null
    throw error
  }
}

/**
 * Every conversation this approval has to appear in.
 *
 * `approverUserIds` is what `createApprovalUserAlerts` returned — the people
 * the server already decided must answer. An approver who can read the
 * originating channel needs no second copy: the card is already in front of
 * them.
 */
export const resolveApprovalCardTargets = async (
  tx: TransactionClient,
  input: {
    approverUserIds: string[]
    organizationId: string
    /** The team the approval is in: an approver's copy goes to their assistant there. */
    teamId: string
    originChannelId: string | null
    originSystemChannelType?: string | null
    originThreadId: string | null
    approverSelf?: AuthorizedActionContext
    ownerGrant?: PrivateTicketOwnerGrant
    preparedAudience?: PreparedTeamMembershipSnapshot
  },
): Promise<ApprovalCardTarget[]> => {
  if ('$transaction' in tx) return tx.$transaction(transaction => resolveApprovalCardTargets(transaction, input))
  const targets: ApprovalCardTarget[] = []
  if (input.originThreadId && input.originChannelId) {
    targets.push({
      channelId: input.originChannelId,
      placement: 'origin',
      systemChannelType: input.originSystemChannelType ?? null,
      threadId: input.originThreadId,
      userId: null,
    })
  }

  const members = await approversInTeam(tx, input)
  // The organisation's one assistant. An approval is not a reason to create the
  // agent itself, only a member's conversation with it.
  const assistantAgent = members.size === 0 ? null : await tx.agent.findFirst({
    select: { id: true },
    where: { agentKind: 'personal_assistant', organizationId: input.organizationId },
  })
  for (const userId of input.approverUserIds) {
    if (!assistantAgent || !members.has(userId)) continue
    if (
      input.originChannelId
      && await canReadChannel(tx, { channelId: input.originChannelId, userId })
    ) {
      continue
    }
    const assistant = await personalAssistantTarget(tx, {
      agentId: assistantAgent.id,
      organizationId: input.organizationId,
      teamId: input.teamId,
      userId,
    })
    // Not the same thread twice: a proposal raised inside somebody's own
    // assistant conversation is already in front of exactly the right person.
    if (assistant && !targets.some((target) => target.threadId === assistant.threadId)) {
      targets.push({ ...assistant, placement: 'assistant', userId })
    }
  }

  return targets
}

/**
 * Write the card. The caller announces it — this module writes rows, exactly as
 * `createSystemAuthoredMessage` does and for the same reason.
 */
export const postApprovalCards = async (
  tx: TransactionClient,
  input: {
    agentId: string | null
    content: string
    gate: ApprovalGateMetadata
    targets: ApprovalCardTarget[]
  },
): Promise<(ApprovalCardTarget & { messageId: string })[]> => {
  let gate = input.gate
  if (gate.action === APPROVAL_ACTIONS.knowledgePagePublish) {
    // Superseding can race posting the card after the request commits.
    if ('$transaction' in tx) return tx.$transaction(transaction => postApprovalCards(transaction, input))
    const [approval] = await tx.$queryRaw<Array<{ status: ApprovalGateMetadata['status'] }>>`
      SELECT status FROM approval_requests WHERE id = ${gate.approvalId}::uuid FOR SHARE
    `
    if (!approval) return []
    gate = { ...gate, status: approval.status }
  }
  const written: (ApprovalCardTarget & { messageId: string })[] = []
  for (const target of input.targets) {
    const message = await createSystemAuthoredMessage(tx as Prisma.TransactionClient, {
      agentId: input.agentId,
      content: input.content,
      followedByUserIds: target.userId ? [target.userId] : [],
      metadata: { approvalGate: gate } as Prisma.InputJsonValue,
      role: 'assistant',
      threadId: target.threadId,
    })
    written.push({ ...target, messageId: message.id })
  }
  return written
}

export { updateApprovalCardsStatus } from '@nessie/db'
