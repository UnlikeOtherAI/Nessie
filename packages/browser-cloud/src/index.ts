export {
  CLOUD_BROWSER_ERROR_CODES,
  CloudBrowserError,
  CloudBrowserUnknownOutcomeError,
  isCloudBrowserError,
  type CloudBrowserErrorCode,
} from './errors.js'

export {
  assertBrowserbaseUrl,
  createBrowserbaseClient,
  isBrowserbaseHost,
  type BrowserbaseClient,
  type BrowserbaseCredentials,
  type BrowserbaseLiveView,
  type BrowserbaseSession,
  type CreateSessionInput,
} from './browserbase-client.js'

export { openPinnedWebSocket, type PinnedWebSocket } from './pinned-websocket.js'

export { connectCdp, type CdpClient, type CdpTargetEvent, type TargetAwareCdpClient } from './cdp-client.js'

export { attachedPageChannel, createBrowserPageClient, type BrowserPageClient } from './target-page.js'

export {
  actInBrowser,
  currentPageUrl,
  observeBrowser,
  renderObservation,
  type BrowserActResult,
  type BrowserObservation,
  type ObservedNode,
} from './browser-actions.js'
export { pressBrowserKey, type BrowserKey } from './key-press.js'

export {
  claimSessionControl,
  CONTROL_CLAIM_TTL_MS,
  expireStaleControlClaims,
  hasActiveSessionControlClaim,
  releaseSessionControl,
  userMayClaimCloudBrowserSessionControl,
  cloudBrowserSettings,
  findLiveSessionsForRun,
  BLOCKING_SESSION_STATUSES,
  LIVE_SESSION_STATUSES,
  markConnectionNeedsAttention,
  markSessionAuthenticated,
  openCloudBrowserSession,
  reapExpiredCloudBrowserSessions,
  releaseCloudBrowser,
  releaseCloudBrowserSession,
  releaseSessionsForRun,
  resolveConnectionForRun,
  touchResumedSession,
  type CloudBrowserDeps,
  type LiveSessionRow,
  type OpenSessionInput,
  type OpenSessionResult,
  type ResolvedConnection,
  withCloudBrowserSessionControlLock,
} from './session-lifecycle.js'

export {
  connectCloudBrowser,
  describeConnectError,
  disconnectCloudBrowser,
  listCloudBrowserConnections,
  persistCloudBrowserConnection,
  probeCloudBrowserConnection,
  validateCloudBrowserConnectionInput,
  type CloudBrowserConnectionPersistenceDeps,
  type CloudBrowserConnectionProbeDeps,
  type ConnectCloudBrowserInput,
  type ConnectionDeps,
  type ConnectionScope,
  type ConnectionSummary,
} from './connection-management.js'

export {
  loadSessionCapability,
  persistOriginGate,
  sealConnectCapability,
  type PersistedSessionCapability,
} from './session-capability.js'

export {
  agentBrowserScope,
  ensureAgentBrowser,
  reconcileTombstonedAgentBrowsers,
  resetAgentBrowser,
  resolveDurableBrowserConnection,
  type AgentBrowserRow,
} from './agent-browser.js'

export { browserTeamForChannel } from './session-team.js'

export {
  BROWSER_SESSION_KINDS,
  chooseBrowserSession,
  isBrowserSessionKind,
  personalSessionAllowed,
  type BrowserSessionChoice,
  type BrowserSessionKind,
  type BrowserSessionRefusal,
} from './session-choice.js'

export {
  agentBrowserLoginStatus,
  LOGIN_STATUS_SELECT,
  loadAgentBrowserLoginStatus,
  loginStatusOf,
  recordAgentBrowserLogin,
  viewerMaySeeAgentBrowser,
  type AgentBrowserLoginStatus,
} from './agent-browser-access.js'

export {
  AGENT_BROWSER_TAB_LIMIT,
  CAPTURE_TIMEOUT_MS,
  captureSessionTabs,
  captureTabsAtConnectUrl,
  captureUndrivenSessionTabs,
  listAgentBrowserTabs,
  persistAgentBrowserTabs,
  restoreBrowserTabs,
  SCREENSHOT_MAX_BYTES,
  sessionTabOwner,
  snapshotBrowserTabs,
  type AgentBrowserTabRecord,
  type CapturedTab,
  type TabOwner,
} from './agent-browser-tabs.js'

export { resumeAgentBrowser, type ResumeAgentBrowserInput } from './resume.js'

export {
  isPrivateBrowserHome,
  type PrivateBrowserHome,
  type PrivateBrowserHomeDatabase,
} from './private-browser-home.js'

export { selfConversationTeam } from './self-conversation.js'
export { hasBrowserTeamMembership, type BrowserTeamMembershipDatabase } from './team-membership.js'

export {
  attachOwnedPage,
  closeLiveTab,
  closeOwnedTabs,
  createOwnedTab,
  liveTabs,
  newTabHandle,
  openLiveTab,
  ownedPages,
  readTabHandles,
  recordTabHandles,
  selectLiveTab,
  selectOwnedTarget,
  type LiveTab,
} from './tab-handles.js'

export {
  importBrowserCookies,
  prepareImportedCookies,
  type ImportedBrowserCookie,
} from './cookie-import.js'

export type { PersonalBrowser } from './cookie-import.js'

export { listCloudBrowserConnectionMetadata } from './connection-directory.js'

export {
  deleteSecureEntry,
  deleteSpentSecureEntries,
  documentHoldsSecureEntry,
  findSecureEntry,
  forgetSecureEntries,
  loadSecureEntryScrub,
  recordSecureEntryFailure,
  sealSecureEntry,
  SECURE_ENTRY_MASK,
  SECURE_ENTRY_MAX_ATTEMPTS,
  SECURE_ENTRY_MIN_SCRUB_LENGTH,
  SECURE_ENTRY_TTL_MS,
  takeSecureEntryForFill,
  type SecureEntryRecord,
  type SecureEntryScrub,
} from './secure-entry.js'

export {
  enterSecureValue,
  inspectSecureField,
  isPasswordInputNode,
  originOf,
  topLevelDocument,
  type SecureFieldInspection,
} from './secure-entry-field.js'

export { LOCAL_CDP_ENDPOINT_ENV, localCdpProviderFromEnv } from './local-cdp-provider.js'

export type { CloudBrowserBilling, CloudBrowserPayer } from './billing.js'
export type { BrowserbaseSessionReceipt } from './browserbase-receipt.js'
