import { Prisma, type PrismaClient, type Agent } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { agentPageFundingRead } from './agent-page-funding-facts.js'
import { agentPageMailboxRead } from './agent-page-mailbox-facts.js'

/** Current account settings share a statement and snapshot, with their existing domain projectors.
 * These are metadata reads: neither funding catalogues nor mailbox contents are loaded.
 */
export const readAgentPageAccountFacts = async (prisma: PrismaClient, actor: AuthorizedActionContext, agent: Agent) => {
  const funding = agentPageFundingRead(actor, agent, agent.teamId ?? actor.tenant.teamId ?? null)
  const mailbox = agentPageMailboxRead(actor, agent)
  const rows = await prisma.$queryRaw<Array<{
    funding: Parameters<typeof funding.project>[0]; mailbox: Parameters<typeof mailbox.project>[0]
  }>>(Prisma.sql`SELECT (SELECT to_jsonb(f) FROM (${funding.query}) f) AS funding,
    (SELECT to_jsonb(m) FROM (${mailbox.query}) m) AS mailbox`)
  return { funding: funding.project(rows[0]!.funding), mailbox: mailbox.project(rows[0]!.mailbox) }
}
