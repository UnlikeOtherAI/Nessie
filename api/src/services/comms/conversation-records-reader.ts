import type { AuthorizedActionContext } from '@nessie/schemas'

import type { RouteDeps } from '../../routes/types.js'
import { lazyClientRecordEffects, readClientForRecordLine } from './clients-record-effect.js'
import { listConversationRecords } from './conversation-records.js'

export const createConversationRecordsReader = (deps: RouteDeps) => {
  const services = lazyClientRecordEffects(deps)
  return (actor: AuthorizedActionContext, conversationId: string) =>
    listConversationRecords(deps.prisma, actor, conversationId, {
      readClient: (viewer, reference) => readClientForRecordLine(services(), viewer, reference),
      readPeople: async (viewer, userIds) => {
        const teamId = viewer.tenant.teamId
        if (!teamId) return new Map()
        const identity = viewer.actionContext.uoaIdentity
        const people = await deps.personDisplays.resolve(deps.prisma, { organizationId: viewer.tenant.organizationId,
          teamId, userIds, ...(identity ? { identity } : {}) })
        return new Map(people.map((person) => [person.userId, person.displayName]))
      },
    })
}
