import type { PrismaClient } from '@prisma/client'
import {
  preparePrivateTicketWorkOwnerGrant, type HumanAuthorityAdmission, type PrivateTicketOwnerGrant,
} from '@nessie/runtime'
import { ResumeRollback, UoaRosterUnavailableError } from '@nessie/team-admin'

/** Read the work's immutable authorizer before a continuation takes product locks.
 * The person pressing Continue or Approve has their own separate request admission.
 */
export const prepareRunOwnerGrant = async (
  prisma: PrismaClient, input: { runId: string; organizationId: string }, admission?: HumanAuthorityAdmission,
): Promise<PrivateTicketOwnerGrant | undefined> => {
  const run = await prisma.run.findFirst({ where: { id: input.runId,
    thread: { channel: { organizationId: input.organizationId } } },
  select: { agentId: true, ticketWorkId: true } })
  if (!run) throw new ResumeRollback('invalid_resume_state')
  if (!run.ticketWorkId) return undefined
  const prepared = await preparePrivateTicketWorkOwnerGrant(prisma, {
    organizationId: input.organizationId, agentId: run.agentId, ticketWorkId: run.ticketWorkId,
  }, admission)
  if (prepared.decision.status === 'local') return undefined
  if (prepared.decision.status === 'unavailable') {
    throw new UoaRosterUnavailableError('The original work authorizer could not be checked.')
  }
  if (prepared.decision.status !== 'allowed' || !('grant' in prepared) || !prepared.grant) {
    throw new ResumeRollback('invalid_resume_state')
  }
  return prepared.grant
}
