/**
 * Public cross-section facade for the `workflows` section.
 *
 * Every other API section or CLI script that needs policy, approval, secret
 * vault, trigger, disclosure-grant, or resource-lock domain helpers must
 * import them exclusively through this module. When `workflows` is extracted
 * into its own server, these functions become the typed inter-service client
 * boundary.
 */
export {
  checkPolicy,
  checkPolicyBatch,
  getEffectivePolicy,
} from './services/policy.js'
export {
  seedDefaultPolicies,
  type PolicySeedClient,
  type PolicySeedResult,
} from './services/policy-seed.js'
export {
  approvalVisibilityWhere,
  createApprovalRequest,
  createApprovalRequestOnce,
  getApprovalRequest,
  getPendingApprovalCount,
  listApprovalRequests,
  resolveApprovalRequest,
  sweepExpiredApprovals,
  TooManyPendingApprovalsError,
  type ApprovalRequester,
  type CreateApprovalInput,
} from './services/approvals.js'
export {
  drainTerminalizedRun,
  expirePendingDeepCrmApprovalsForTeam,
  expirePendingToolApprovalsForRun,
  PARKED_RUN_APPROVAL_ACTIONS,
  resumeDeepCrmRunFromApproval,
  resumeRunFromApproval,
  terminalizeExpiredToolApproval,
  terminalizeRejectedToolApproval,
  terminalizeWaitingApprovalRunInTransaction,
  type DeepCrmApprovalPresser,
  type ResumeApprovalResult,
  type TerminalizedApprovalRun,
} from './services/approval-resume.js'
export {
  canManageSecret,
  canManageSecretScope,
  findLockAboveScope,
  hasSecretPermission,
  putSecretInVault,
  SecretScopeSchema,
  secretsVisibleToActor,
  vaultSecretName,
  type SecretGrantLookup,
  type SecretScope,
  type VaultSecretWrite,
} from './services/secret-vault-write.js'
export {
  infisicalSecretPath,
  InfisicalVault,
  InfisicalVaultError,
  type InfisicalSecretNamespace,
} from './services/infisical-vault.js'
export {
  AtRestSecretRotationError,
  rotateDurableAtRestSecrets,
  type AtRestSecretRotationResult,
} from './services/at-rest-secret-rotation.js'
export {
  dispatchAgentTrigger,
  type DispatchTriggerResult,
} from './services/trigger-dispatch.js'
export {
  listOrganizationTriggers,
} from './services/trigger-crud.js'
export {
  ALLOWED_GRANT_DURATIONS,
  DisclosureGrantError,
  grantMessageDisclosure,
  grantScopeDisclosure,
  resolveGrantedScopeKeys,
} from './services/disclosure-grants.js'
export {
  acquireResourceLock,
  listResourceLocks,
  releaseResourceLock,
} from './services/resource-locks.js'
