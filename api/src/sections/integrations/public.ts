/**
 * Public cross-section facade for the `integrations` section.
 *
 * Every other API section (and legacy route/service) that needs integrations
 * domain facts or helpers must import them exclusively through this module.
 * When `integrations` is extracted into its own server, these exports become
 * the typed inter-service client boundary.
 */
export {
  buildDashboardEgressPolicy,
  createDashboardCredentialStore,
  createDashboardDatasetLoader,
} from './services/dashboard-runtime.js'
export {
  auditDeepCrm,
  disableDeepCrmForTeam,
  drainDeepCrmClosedRuns,
  enableDeepCrmForTeam,
  projectionAuditMetadata,
  syncDeepCrmTeam,
  type DeepCrmDisableResult,
} from './services/deepcrm-activation.js'
export {
  canConfigureTeamCrm,
  deepCrmApproverRefusal,
  deepCrmSessionPerson,
  withDeepCrmReadiness,
} from './services/deepcrm-readiness.js'
export {
  adoptSyncIdentity,
  DeepCrmSyncFailure,
  probeDeepCrmTeam,
  readDeepCrmToolList,
  type DeepCrmFreshList,
  type DeepCrmProbeFn,
} from './services/deepcrm-sync.js'
export { createGithubIssue } from './services/github.js'
export {
  listIntegratedProducts,
  setProductTeamEnablement,
  syncUoaProductAccountLinks,
} from './services/integrations.js'
export {
  AGENT_CREDENTIAL_TTL_MS,
  isAgentCredentialToken,
  revokeAgentAccessCredential,
  touchAgentAccessCredential,
  verifyAgentAccessCredential,
} from './services/mcp-agent/agent-credential.js'
export {
  loadToolCallAttachments,
  type ToolCallAttachmentViewer,
} from './services/tool-call-attachments.js'
export {
  createGrant,
  ToolGrantError,
  TOOL_GRANT_ERROR_CODES,
} from './services/tool-grants.js'
export {
  deleteBundle,
  getBundle,
  importBundle,
  listBundles,
  transitionBundleStatus,
  ToolBundleError,
  TOOL_BUNDLE_ERROR_CODES,
} from './services/tool-bundles.js'
export {
  CAPABILITY_ERROR_CODES,
  CapabilityError,
  createTemporaryContextSession,
  dropTemporaryContextSession,
  listTemporaryContextSessions,
} from './services/capabilities.js'
export {
  isWebSearchConfigured,
  searchWebForPerson,
} from './services/web-search.js'
export { sendMcpError } from './routes/mcp/shared.js'
