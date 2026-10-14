import type { Prisma } from '@prisma/client'
import { buildVisibleAgentWhere } from '@nessie/db'
import type { NewsletterAgent, NewsletterSender } from '@nessie/schemas'

import type { NewsletterDb } from './newsletter-campaign-view.js'
import { NewsletterError, type NewsletterScope } from './newsletter-errors.js'
import type { MailboxConnectionRow } from './mailbox-connection-endpoints.js'

/**
 * Who a newsletter is sent through, and who is told what its recipients did
 * (docs/standards/newsletter.md → "Sending", "Follow-up"). Both mirror a rule
 * the product already has rather than make a second one.
 */

/**
 * The team mailboxes this person may send from, as mail is sent by a person
 * today: an active mailbox of their team that they are a member of
 * (`mailboxForActor`), and — once a mailbox is enrolled as a Clients channel —
 * only for somebody that channel grants (`requireCommsDispatchClaim`), while
 * the channel is switched on for sending.
 */
const senderWhere = (scope: NewsletterScope): Prisma.MailboxConnectionWhereInput => ({
  organizationId: scope.organizationId,
  teamId: scope.teamId,
  status: 'active',
  team: { members: { some: { userId: scope.userId } } },
  OR: [
    { commsEndpoint: null },
    { commsEndpoint: { status: 'active', teamId: scope.teamId, grants: { some: { userId: scope.userId } } } },
  ],
})

export const listNewsletterSenders = async (db: NewsletterDb, scope: NewsletterScope): Promise<NewsletterSender[]> => {
  const rows = await db.mailboxConnection.findMany({
    where: senderWhere(scope),
    orderBy: [{ label: 'asc' }, { id: 'asc' }],
    select: { address: true, id: true, label: true },
  })
  return rows.map((row) => ({ address: row.address, connectionId: row.id, label: row.label }))
}

/** The mailbox when this person may send a newsletter through it, else nothing. */
export const findNewsletterSender = (
  db: NewsletterDb,
  scope: NewsletterScope,
  connectionId: string,
): Promise<MailboxConnectionRow | null> =>
  db.mailboxConnection.findFirst({ where: { AND: [{ id: connectionId }, senderWhere(scope)] } })

export const requireNewsletterSender = async (
  db: NewsletterDb,
  scope: NewsletterScope,
  connectionId: string | null,
): Promise<MailboxConnectionRow> => {
  const sender = connectionId ? await findNewsletterSender(db, scope, connectionId) : null
  if (!sender) {
    throw new NewsletterError('NEWSLETTER_SENDER_UNAVAILABLE', 'This mailbox cannot send the newsletter for you')
  }
  return sender
}

/**
 * The agents that may be put in charge of following up: the ones the Clients
 * channel picker offers for a team mailbox (`listCommsEndpointAgentCandidates`)
 * — an ordinary shared agent of this team that the whole team sees and this
 * person can see working. Never the Personal Assistant, a system agent, a
 * private one or an external one.
 */
const agentWhere = (scope: NewsletterScope): Prisma.AgentWhereInput => ({
  AND: [
    buildVisibleAgentWhere({ organizationId: scope.organizationId, teamId: scope.teamId, userId: scope.userId }),
    { visibility: 'team', teamId: scope.teamId, agentKind: 'shared', executionMode: { not: 'external_mcp' } },
  ],
})

export const listNewsletterAgents = async (db: NewsletterDb, scope: NewsletterScope): Promise<NewsletterAgent[]> =>
  db.agent.findMany({
    where: agentWhere(scope),
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    select: { id: true, name: true, visibility: true },
  })

export const requireNewsletterAgent = async (
  db: NewsletterDb,
  scope: NewsletterScope,
  agentId: string,
): Promise<void> => {
  const agent = await db.agent.findFirst({ where: { AND: [{ id: agentId }, agentWhere(scope)] }, select: { id: true } })
  if (!agent) throw new NewsletterError('NEWSLETTER_AGENT_NOT_ALLOWED', 'This agent cannot follow up on newsletters')
}
