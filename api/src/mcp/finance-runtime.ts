import { createMcpSecretResolver } from '@nessie/mcp-manage'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { createFinanceNativeReviewedServices } from '../routes/finance-native-composition.js'
import { receiptSuggestionDeps } from '../routes/finance-cash-receipt-category.js'
import type { ReceiptSuggestionDeps } from '../services/finance-cash/receipt-suggestion.js'
import type { RouteDeps } from '../routes/types.js'
import { deepCrmConnectionFor } from '../services/comms/customer-provider-resolution.js'
import { createFinanceClientService } from '../services/finance-clients/service.js'
import { createFinanceDraftService } from '../services/finance-drafts/service.js'
import { createFinanceNativeTransportServices } from '../services/finance-native-transport/services.js'
import { resolveAdminOrigin } from '../lib/public-admin-origin.js'
import { resolveTeamAppUrl } from '../services/team-app-address.js'

/**
 * What the Finance tools are built with: the services the Finance routes
 * register, never a second reader or writer. Each is made on first use so a
 * server without CRM or file configuration still serves every other section.
 */
export type McpFinanceRuntime = {
  receiptReader: () => ReceiptSuggestionDeps
  clients: () => ReturnType<typeof createFinanceClientService>
  drafts: () => ReturnType<typeof createFinanceDraftService>
  reviewed: () => Pick<ReturnType<typeof createFinanceNativeReviewedServices>, 'lifecycle' | 'settlements' | 'delivery'>
  association?: () => ReturnType<typeof createFinanceNativeReviewedServices>['association']
  native: () => ReturnType<typeof createFinanceNativeTransportServices>
  /** The browser address of the selected team's app, where a person completes their own steps. */
  appUrl: (actor: AuthorizedActionContext) => Promise<string | null>
}

const once = <T>(make: () => T) => {
  let made: T | undefined
  return () => made ??= make()
}

export const createMcpFinanceRuntime = (
  deps: RouteDeps, logger: ReceiptSuggestionDeps['logger'], overrides: Partial<McpFinanceRuntime> = {},
): McpFinanceRuntime => {
  const clients = overrides.clients ?? once(() => createFinanceClientService({
    prisma: deps.prisma, encryptionKeyRing: deps.encryptionKeyRing,
    secretResolver: createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing),
    deepCrm: deepCrmConnectionFor(deps),
  }))
  return {
    receiptReader: () => receiptSuggestionDeps(deps, logger),
    clients,
    drafts: once(() => createFinanceDraftService({ prisma: deps.prisma, fileService: deps.fileService,
      crmEndpoint: deepCrmConnectionFor(deps).mcpUrl, clients: clients() })),
    reviewed: once(() => createFinanceNativeReviewedServices(deps)),
    association: once(() => createFinanceNativeReviewedServices(deps).association),
    native: once(() => createFinanceNativeTransportServices(deps.prisma)),
    appUrl: async actor => {
      const externalTeam = actor.actionContext.uoaIdentity?.teamId
      const team = deps.teamHostBaseDomain && externalTeam ? await resolveTeamAppUrl(deps, externalTeam) : null
      return team ?? resolveAdminOrigin(deps.config) ?? null
    },
    ...overrides,
  }
}
