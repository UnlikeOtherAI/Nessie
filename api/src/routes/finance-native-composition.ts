import { createMcpSecretResolver } from '@nessie/mcp-manage'
import { deepCrmConnectionFor } from '../services/comms/customer-provider-resolution.js'
import { createFinanceNativeSettlementService } from '../services/finance-native-settlement/index.js'
import type { RouteDeps } from './types.js'

/** Server-owned canonical CRM dependencies. No body field supplies admission or authority. */
export const createFinanceNativeReviewedServices = (deps: RouteDeps) => {
  const crm = { prisma: deps.prisma, encryptionKeyRing: deps.encryptionKeyRing,
    secretResolver: createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing),
    deepCrm: deepCrmConnectionFor(deps) }
  return { settlements: createFinanceNativeSettlementService(crm) }
}
