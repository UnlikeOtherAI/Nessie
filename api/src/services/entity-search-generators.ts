import type { PrismaClient } from '@prisma/client'
import { canUseTeamSection, selectedTeamIdOf } from '@nessie/db'
import { createAppSearchGenerator, createMcpSecretResolver } from '@nessie/mcp-manage'
import type { SearchGeneratorSet } from '@nessie/retrieval'
import { createAgentMailSearchGenerator, listReadableAgentMailboxIds } from '@nessie/runtime'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'
import {
  createAgentSearchGenerator, createConnectedMailSearchGenerator, createPersonSearchGenerator,
  createProjectSearchGenerator, createTicketSearchGenerator, readTeamRoster,
} from '@nessie/team-admin'

import type { RouteDeps } from '../routes/types.js'
import { createChannelSearchGenerator } from './channel-search.js'
import {
  createDeepCrmSearchGenerator, DEEPCRM_SEARCH_ADMISSION_CONFIRMED, deepCrmRecordSearch,
} from './comms/crm-records/deepcrm-search-generator.js'
import { createCrmRecordService } from './comms/crm-records/service.js'
import { deepCrmConnectionFor } from './comms/customer-provider-resolution.js'
import { createPersonMessageSearchGenerator } from './message-search.js'

/**
 * What remote, mailbox and message kinds need beyond the database: the secrets,
 * identities and directory their owners already use.
 */
export type PersonSearchServices = Pick<RouteDeps,
  'authSecret' | 'config' | 'deepCrmMcpIdentity' | 'encryptionKeyRing' | 'personDisplays' | 'uoaAssuranceResolver'
  | 'uoaIdentityDirectory'>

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
  services: PersonSearchServices,
): Promise<SearchGeneratorSet> => {
  const outside = { notOffered: 'outside_search' } as const
  const mail = await canUseTeamSection(prisma, actor, 'comms')
  const projects = await canUseTeamSection(prisma, actor, 'projects')
  const teamId = selectedTeamIdOf(actor.tenant)
  const reader = { organizationId: actor.tenant.organizationId, teamId, userId: actor.actor.actorId,
    uoaIdentity: actor.actionContext.uoaIdentity }
  return {
    ticket: projects
      ? createTicketSearchGenerator(prisma, { isOrganizationAdmin: isAdminActor(actor) })
      : { notOffered: 'section_disabled' },
    message: createPersonMessageSearchGenerator(prisma, actor, services.personDisplays),
    document: outside,
    channel: createChannelSearchGenerator(prisma),
    project: projects
      ? createProjectSearchGenerator(prisma, { isOrganizationAdmin: isAdminActor(actor) })
      : { notOffered: 'section_disabled' },
    // The selected team's roster from its authority, through the directory's bounded cache of the same read.
    person: createPersonSearchGenerator(prisma, { roster: (viewer) => readTeamRoster(prisma, viewer, {
      uoaIdentity: actor.actionContext.uoaIdentity,
      listUoaMembers: (team, identity) => services.uoaIdentityDirectory.list({ ...team, identity,
        assuranceResolver: services.uoaAssuranceResolver }),
    }) }),
    agent: createAgentSearchGenerator(prisma, { includeUnbound: isAdminActor(actor), includeSystemManaged: true,
      sourceActor: actor }),
    // The App Store is the Admin section's; the search box no longer decides that on its own.
    app: await canUseTeamSection(prisma, actor, 'admin') ? createAppSearchGenerator(prisma, actor)
      : { notOffered: 'section_disabled' },
    memory: outside,
    mail_message: mail ? createAgentMailSearchGenerator(prisma, { readableMailboxIds: () =>
      listReadableAgentMailboxIds(prisma, reader, { actorContext: actor,
        assuranceResolver: services.uoaAssuranceResolver }) }) : { notOffered: 'section_disabled' },
    // A paired program reads mail only through its own mailbox grants, as the Mail routes require.
    mail_thread: !mail ? { notOffered: 'section_disabled' } : actor.actionContext.agentCredentialId ? outside
      : createConnectedMailSearchGenerator(prisma, { uoaTeamRoles: actor.actionContext.uoaTeamRoles },
        { encryptionSecret: services.encryptionKeyRing, threadTokenSecret: services.authSecret }),
    // Out until CL-B3 confirms DeepCRM admits the name filter inside its own query (evals D6).
    crm_record: mail && DEEPCRM_SEARCH_ADMISSION_CONFIRMED
      ? createDeepCrmSearchGenerator(deepCrmRecordSearch(createCrmRecordService({ prisma,
        secretResolver: createMcpSecretResolver(prisma, services.encryptionKeyRing),
        deepCrm: deepCrmConnectionFor(services), encryptionKeyRing: services.encryptionKeyRing }), actor, teamId))
      : outside,
  }
}
