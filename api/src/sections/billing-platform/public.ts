/**
 * Public cross-section facade for the `billing-platform` section.
 *
 * Every other API section that needs billing, budget-scope naming, ops-health,
 * push-credential, or token-ledger facts must import them exclusively through
 * this module. When `billing-platform` is extracted into its own server, these
 * functions become the typed inter-service client boundary.
 */
export { withBudgetScopeNames } from './services/budget-scope-names.js'
export { getOpsHealth, getReadiness, getWorkerHealth } from './services/ops-health.js'
export {
  createPushCredentialsService,
  PushCredentialError,
} from './services/push-credentials.js'
export {
  createPricingProfile,
  deletePricingProfile,
  getConnectorUsageSummary,
  getFileUsageSummary,
  getMonthlyEstimate,
  getRunOutcomeUsageSummary,
  getTokenUsageSummary,
  listPricingProfiles,
} from './services/token-ledger.js'
export {
  confirmUoaDirectServiceAccess,
  UoaBillingError,
} from './services/uoa-billing-client.js'
