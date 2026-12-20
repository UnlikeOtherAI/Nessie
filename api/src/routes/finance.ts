import type { FastifyInstance } from 'fastify'
import type { RouteDeps } from './types.js'
import { registerFinanceNativeRoutes } from './finance-native.js'
import { registerFinanceCashRoutes } from './finance-cash.js'
import { registerFinanceBooksRoutes } from './finance-books.js'
import { registerFinanceDraftRoutes } from './finance-drafts.js'
import { registerFinanceClientRoutes } from './finance-clients.js'
import { registerGeneralLedgerRoutes } from './finance-general-ledger.js'

import { registerFinanceTeamAccessRoutes } from './finance-team-access.js'
import { registerFinanceEntityRoutes } from './finance-entities.js'
import { registerFinanceComplianceRoutes } from './finance-compliance.js'
import { registerFinanceCfoSandboxRoutes } from './finance-cfo-sandbox.js'
import { registerFinanceTermsRoutes } from './finance-terms.js'

export function registerFinanceRoutes(app: FastifyInstance, deps: RouteDeps) {
  registerFinanceTermsRoutes(app, deps)
  registerFinanceTeamAccessRoutes(app, deps)
  registerFinanceEntityRoutes(app, deps)
  registerFinanceComplianceRoutes(app, deps)
  registerFinanceCfoSandboxRoutes(app, deps)
  registerFinanceClientRoutes(app, deps)
  registerFinanceDraftRoutes(app, deps)
  registerFinanceBooksRoutes(app, deps)
  registerFinanceNativeRoutes(app, deps)
  registerFinanceCashRoutes(app, deps)
  registerGeneralLedgerRoutes(app, deps)
}
