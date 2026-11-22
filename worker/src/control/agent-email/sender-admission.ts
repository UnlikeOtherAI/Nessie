import type { AgentMailbox, PrismaClient } from '@prisma/client'
import { authenticatedSender, normalizeSender, type ReceiptVerdicts } from '@nessie/agent-mail'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { listTeamMembers, matchMailboxSender, UoaRosterIdentityError, UoaRosterRejectedError,
  withUoaRosterSubjectAssertion } from '@nessie/team-admin'
import { HumanAuthorityDeferredError } from '../../run/human-authority.js'
import { mailboxExecutionOrigin } from './authority.js'

export type SenderAdmission = 'allowed' | 'team_member' | 'not_allowed' | 'unverified' | 'blocked'

type AdmissionMailbox = Pick<AgentMailbox, 'id' | 'organizationId' | 'teamId' | 'inferenceOrigin'
  | 'principalUserId' | 'createdByUserId'>

const MAX_ROSTER_PAGES = 50

/**
 * Whether the From address is a current member of the mailbox's team. Team
 * membership and people's addresses are UnlikeOtherAI's, so a bound
 * organisation's roster is read live as the person who turned receiving on —
 * never copied into Nessie. An unbound install asks its own membership.
 */
const isTeamMemberAddress = async (
  prisma: PrismaClient, mailbox: AdmissionMailbox, sender: string, admission?: HumanAuthorityAdmission,
): Promise<boolean> => {
  const organization = await prisma.organization.findUnique({ where: { id: mailbox.organizationId },
    select: { externalOrgId: true } })
  if (!organization) throw new HumanAuthorityDeferredError('denied')
  if (!organization.externalOrgId) {
    return await prisma.teamMember.count({ where: { teamId: mailbox.teamId, user: {
      email: { equals: sender, mode: 'insensitive' },
      organizationMembers: { some: { organizationId: mailbox.organizationId, deactivatedAt: null } },
    } } }) > 0
  }
  const { origin } = mailboxExecutionOrigin(mailbox)
  if (!origin?.uoaIdentity || !admission?.assuranceResolver) throw new HumanAuthorityDeferredError('unavailable')
  const team = await prisma.team.findFirst({ where: { id: mailbox.teamId,
    project: { organizationId: mailbox.organizationId }, externalOrgId: origin.uoaIdentity.organizationId,
    externalTeamId: origin.uoaIdentity.teamId }, select: { externalOrgId: true, externalTeamId: true } })
  if (!team?.externalOrgId || !team.externalTeamId) throw new HumanAuthorityDeferredError('denied')
  const target = { externalOrgId: team.externalOrgId, externalTeamId: team.externalTeamId }
  try {
    const deps = await withUoaRosterSubjectAssertion(target, origin.uoaIdentity,
      { assuranceResolver: admission.assuranceResolver })
    const cursors = new Set<string>()
    let cursor: string | undefined
    for (let page = 0; page < MAX_ROSTER_PAGES; page++) {
      const result = await listTeamMembers(target, { status: 'ACTIVE', limit: 100, ...(cursor ? { cursor } : {}) }, deps)
      if (result.items.some((member) => member.orgRole !== null && member.email
        && normalizeSender(member.email) === sender)) return true
      if (!result.meta.hasMore) return false
      if (!result.meta.nextCursor || cursors.has(result.meta.nextCursor)) break
      cursor = result.meta.nextCursor
      cursors.add(cursor)
    }
  } catch (error) {
    if (error instanceof HumanAuthorityDeferredError) throw error
    throw new HumanAuthorityDeferredError(error instanceof UoaRosterIdentityError
      || error instanceof UoaRosterRejectedError ? 'denied' : 'unavailable')
  }
  // A roster that never ends is not an answer; retry rather than refuse a member.
  throw new HumanAuthorityDeferredError('unavailable')
}

/**
 * Who may reach the agent. By default only its team; besides them, the
 * senders on the mailbox's allowed list (exact addresses, whole domains, and
 * everybody an approved agent email went to). Every admitted sender must be
 * proven: an allowed From only counts when DMARC aligned it, since anyone can
 * write somebody else's address in a header. A message a manager restored is
 * vouched for and skips this check, never Jev's.
 */
export const admitEmailSender = async (
  prisma: PrismaClient, mailbox: AdmissionMailbox,
  input: { fromAddress: string; verdicts: ReceiptVerdicts; vouched: boolean },
  admission?: HumanAuthorityAdmission,
): Promise<SenderAdmission> => {
  if (input.vouched) return 'allowed'
  const sender = normalizeSender(input.fromAddress)
  const rules = await matchMailboxSender(prisma, { mailboxId: mailbox.id, sender })
  if (rules.blocked) return 'blocked'
  if (!authenticatedSender(input.verdicts)) return 'unverified'
  if (rules.allowed) return 'allowed'
  return await isTeamMemberAddress(prisma, mailbox, sender, admission) ? 'team_member' : 'not_allowed'
}
