import type { AgentMailbox, PrismaClient } from '@prisma/client'
import { authenticatedSender, normalizeSender, type ReceiptVerdicts } from '@nessie/agent-mail'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { matchMailboxSender } from '@nessie/team-admin'
import { walkMailboxTeamRoster } from './team-roster.js'

export type SenderAdmission = 'allowed' | 'team_member' | 'not_allowed' | 'unverified' | 'blocked'

type AdmissionMailbox = Pick<AgentMailbox, 'id' | 'organizationId' | 'teamId' | 'inferenceOrigin'
  | 'principalUserId' | 'createdByUserId'>

/** Whether the From address is a current member of the mailbox's team, read live (`walkMailboxTeamRoster`). */
const isTeamMemberAddress = (
  prisma: PrismaClient, mailbox: AdmissionMailbox, sender: string, admission?: HumanAuthorityAdmission,
): Promise<boolean> => walkMailboxTeamRoster(prisma, mailbox, admission,
  (member) => normalizeSender(member.email) === sender)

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
