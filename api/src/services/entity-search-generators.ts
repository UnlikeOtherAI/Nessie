import type { PrismaClient } from '@prisma/client'
import { canUseTeamSection } from '@nessie/db'
import type { SearchGeneratorSet } from '@nessie/retrieval'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'
import { createTicketSearchGenerator } from '@nessie/team-admin'

import type { RouteDeps } from '../routes/types.js'
import { personDocumentSearchGenerator } from './knowledge-page-search.js'
import { personMemorySearchGenerator } from './thoughts.js'

/**
 * The kinds `GET /api/search` offers a signed-in person, one decision per
 * kind (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md).
 *
 * The record is exhaustive over `SearchKind`, so a kind added to the search
 * does not compile here until this surface decides it. A kind whose generator
 * has not been swept in yet says so honestly as `outside_search` rather than
 * as searched-and-empty; each sweep tranche replaces its own line.
 */
export const personSearchGenerators = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  /** What a kind's owner needs to build its reader for this person (the live space viewer, the memory service). */
  deps: RouteDeps,
): Promise<SearchGeneratorSet> => {
  const outside = { notOffered: 'outside_search' } as const
  return {
    ticket: await canUseTeamSection(prisma, actor, 'projects')
      ? createTicketSearchGenerator(prisma, { isOrganizationAdmin: isAdminActor(actor) })
      : { notOffered: 'section_disabled' },
    message: outside,
    document: await personDocumentSearchGenerator(deps, actor),
    channel: outside,
    project: outside,
    person: outside,
    agent: outside,
    app: outside,
    memory: personMemorySearchGenerator(deps.thoughtService, actor),
    mail_message: outside,
    mail_thread: outside,
    crm_record: outside,
  }
}
