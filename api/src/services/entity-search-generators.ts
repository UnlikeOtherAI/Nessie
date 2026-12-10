import type { PrismaClient } from '@prisma/client'
import { canUseTeamSection, selectedTeamIdOf } from '@nessie/db'
import { createMcpSecretResolver } from '@nessie/mcp-manage'
import type { SearchGeneratorSet } from '@nessie/retrieval'
import { createAgentMailSearchGenerator, listReadableAgentMailboxIds } from '@nessie/runtime'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'
import { createConnectedMailSearchGenerator, createTicketSearchGenerator } from '@nessie/team-admin'

import type { RouteDeps } from '../routes/types.js'
import { createChannelSearchGenerator } from './channel-search.js'
import {
  createDeepCrmSearchGenerator, DEEPCRM_SEARCH_ADMISSION_CONFIRMED, deepCrmRecordSearch,
} from './comms/crm-records/deepcrm-search-generator.js'
import { createCrmRecordService } from './comms/crm-records/service.js'
import { deepCrmConnectionFor } from './comms/customer-provider-resolution.js'
import { personDocumentSearchGenerator } from './knowledge-page-search.js'
import { createPersonMessageSearchGenerator } from './message-search.js'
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
  /**
   * What each kind's owner needs to build its reader for this person: secrets,
   * identities, the directory, the live space viewer and the memory service.
   */
  deps: RouteDeps,
): Promise<SearchGeneratorSet> => {
  const outside = { notOffered: 'outside_search' } as const
  const mail = await canUseTeamSection(prisma, actor, 'comms')
  const teamId = selectedTeamIdOf(actor.tenant)
  const reader = { organizationId: actor.tenant.organizationId, teamId, userId: actor.actor.actorId,
    uoaIdentity: actor.actionContext.uoaIdentity }
  return {
    ticket: await canUseTeamSection(prisma, actor, 'projects')
      ? createTicketSearchGenerator(prisma, { isOrganizationAdmin: isAdminActor(actor) })
      : { notOffered: 'section_disabled' },
    message: createPersonMessageSearchGenerator(prisma, actor, deps.personDisplays),
    document: await personDocumentSearchGenerator(deps, actor),
    channel: createChannelSearchGenerator(prisma),
    project: outside,
    person: outside,
    agent: outside,
    app: outside,
    memory: personMemorySearchGenerator(deps.thoughtService, actor),
    mail_message: mail ? createAgentMailSearchGenerator(prisma, { readableMailboxIds: () =>
      listReadableAgentMailboxIds(prisma, reader, { actorContext: actor,
        assuranceResolver: deps.uoaAssuranceResolver }) }) : { notOffered: 'section_disabled' },
    // A paired program reads mail only through its own mailbox grants, as the Mail routes require.
    mail_thread: !mail ? { notOffered: 'section_disabled' } : actor.actionContext.agentCredentialId ? outside
      : createConnectedMailSearchGenerator(prisma, { uoaTeamRoles: actor.actionContext.uoaTeamRoles },
        { encryptionSecret: deps.encryptionKeyRing, threadTokenSecret: deps.authSecret }),
    // Out until CL-B3 confirms DeepCRM admits the name filter inside its own query (evals D6).
    crm_record: mail && DEEPCRM_SEARCH_ADMISSION_CONFIRMED
      ? createDeepCrmSearchGenerator(deepCrmRecordSearch(createCrmRecordService({ prisma,
        secretResolver: createMcpSecretResolver(prisma, deps.encryptionKeyRing),
        deepCrm: deepCrmConnectionFor(deps), encryptionKeyRing: deps.encryptionKeyRing }), actor, teamId))
      : outside,
  }
}
