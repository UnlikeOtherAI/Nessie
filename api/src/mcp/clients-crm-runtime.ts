import { createMcpSecretResolver } from '@nessie/mcp-manage'

import type { RouteDeps } from '../routes/types.js'
import { createCrmAuthorityAccess } from '../services/comms/crm-records/access.js'
import { createCrmJournalService } from '../services/comms/crm-records/journal.js'
import { createCrmObjectDefinitionService } from '../services/comms/crm-records/object-definition.js'
import { createCrmRelationService } from '../services/comms/crm-records/relations.js'
import { createCrmRecordService } from '../services/comms/crm-records/service.js'
import { createCrmRecordWatchService } from '../services/comms/crm-records/watch.js'
import { createCrmProfileSetupService } from '../services/comms/crm-records/profile-setup.js'
import { createClientTaskService } from '../services/comms/client-tasks.js'
import { deepCrmConnectionFor } from '../services/comms/customer-provider-resolution.js'
import { createCrmNativeDecisions } from '../services/comms/crm-records/native-decisions.js'

/** The same CRM use cases called by the Clients screens, with no second store or native-tool proxy. */
export const createMcpCrmRuntime = (deps: RouteDeps) => {
  const crm = { prisma: deps.prisma, encryptionKeyRing: deps.encryptionKeyRing,
    secretResolver: createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing),
    deepCrm: deepCrmConnectionFor(deps) }
  const records = createCrmRecordService(crm)
  return { authority: createCrmAuthorityAccess(crm), records, nativeDecisions: createCrmNativeDecisions(deps),
    watches: createCrmRecordWatchService(crm), tasks: createClientTaskService(deps, records),
    profiles: createCrmProfileSetupService(crm),
    objects: createCrmObjectDefinitionService(crm), relations: createCrmRelationService(crm),
    journal: createCrmJournalService(crm) }
}

export type McpCrmRuntime = ReturnType<typeof createMcpCrmRuntime>
