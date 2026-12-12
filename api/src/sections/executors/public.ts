/**
 * Public cross-section facade for the `executors` section.
 *
 * Every other API section (and remaining legacy modules) that needs executor
 * or cloud-browser helpers must import them exclusively through this module.
 */
export {
  AcquireResourceLockBodySchema,
  ResourceLockRecordSchema,
  type ResourceLockRecord,
} from './contracts/execution.js'
export { applyExecutorAgentAccessChange } from './routes/executor-agent-access-change.js'
export { sendExecutorError } from './routes/executor-route-errors.js'
export {
  nudgeAgentAfterHandover,
  type BrowserHandoverInput,
} from './services/browser-handover.js'
export { completeBrowserLoginHandover } from './services/browser-login-handover.js'
export {
  BrowserbaseCardConnectionError,
  persistPreparedBrowserbaseCardConnection,
  prepareBrowserbaseCardConnection,
  type BrowserbaseCardSecretDeps,
  type PreparedBrowserbaseCardConnection,
} from './services/browserbase-card-connection.js'
export {
  issueExecutorDaemonChallenge,
  verifyExecutorDaemonChallenge,
} from './services/executor-daemon-auth.js'
export {
  getExecutorAttentionSummary,
  listExecutorAgentAccess,
} from './services/executor-management-reads.js'
export {
  launchExecutorRun,
  type ExecutorRunLaunchResult,
} from './services/executor-run-launch.js'
