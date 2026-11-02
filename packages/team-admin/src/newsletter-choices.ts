import { COMMS_CONTACT_LIST_LIMITS, type NewsletterAgent, type NewsletterSender } from '@nessie/schemas'

import type { NewsletterDb } from './newsletter-campaign-view.js'
import type { NewsletterScope } from './newsletter-errors.js'
import { listNewsletterAgents, listNewsletterSenders } from './newsletter-senders.js'

/**
 * What a campaign can be addressed with, for the person writing it
 * (docs/standards/newsletter.md → "Agents"): the team's contact lists, the
 * mailboxes they may send from and the agents they may put in charge of
 * following up. Each is the rule its picker already reads, so an id offered
 * here is one the campaign's write accepts from the same person.
 */
export type NewsletterChoices = {
  agents: NewsletterAgent[]
  lists: Array<{ id: string; name: string }>
  senders: NewsletterSender[]
}

export const readNewsletterChoices = async (db: NewsletterDb, scope: NewsletterScope): Promise<NewsletterChoices> => {
  const [lists, senders, agents] = await Promise.all([
    db.commsContactList.findMany({
      where: { organizationId: scope.organizationId, teamId: scope.teamId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: COMMS_CONTACT_LIST_LIMITS.listsPerTeam,
      select: { id: true, name: true },
    }),
    listNewsletterSenders(db, scope),
    listNewsletterAgents(db, scope),
  ])
  return { agents, lists, senders }
}
