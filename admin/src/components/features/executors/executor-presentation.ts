import type {
  ExecutorCodingAgentName, ExecutorRecordResponse, ImplementedExecutorOperationKey,
} from '@nessie/schemas'

// One reading of an executor's scope, shared by the list row, the detail
// header and anything else that names it. Its status is read the same way
// everywhere through `computerStatusSentence` (lib/status-sentences.ts): it
// used to be spelled twice, so the same machine read "online" in green on one
// screen and in grey on the other.

export const executorScopeLabel = (executor: ExecutorRecordResponse): string =>
  executor.sharedWithTeam ? 'Shared' : executor.scope.kind === 'private'
    ? 'Personal'
    : executor.scope.kind === 'project'
      ? 'Project'
      : 'Organisation'

/** Use the same ownership/sharing label in inventory and the detail header. */
export const executorScopeSummary = (executor: ExecutorRecordResponse): string =>
  `${executorScopeLabel(executor)} computer`

export const executorProfilesLabel = (executor: ExecutorRecordResponse): string =>
  executor.profiles.map((profile) => ({
    workspace_sandbox: 'Files and programs', coding_session: 'Coding', connected_browser: 'Connected browser',
  })[profile]).join(', ') || 'Waiting for computer capabilities'

export const EXECUTOR_OPERATION_LABELS: Record<ImplementedExecutorOperationKey, string> = {
  'file.list': 'Browse files',
  'file.read': 'Read files',
  'file.write': 'Edit draft copies',
  'command.run': 'Run permitted programs',
  'browser.open': 'Open an isolated browser',
  'browser.observe': 'Read the isolated browser',
  'browser.act': 'Use the isolated browser',
  'browser.connected.open': 'Connect an approved browser tab',
  'browser.connected.observe': 'Read the connected tab',
  'browser.connected.act': 'Use the connected tab',
  'coding.launch': 'Start a coding session',
  'coding.observe': 'Check coding progress',
  'workspace.review': 'Review draft changes',
  'workspace.promote': 'Apply approved changes to the computer',
  'sandbox.stop': 'Stop a work session',
  'mcp.tools': 'Discover local app tools',
  'mcp.call': 'Use local app tools',
}

export const executorOperationLabel = (key: string): string =>
  EXECUTOR_OPERATION_LABELS[key as ImplementedExecutorOperationKey] ?? key

/** The coding agents the built-in bridge runs, as a person names them. */
export const EXECUTOR_CODING_AGENT_LABELS: Record<ExecutorCodingAgentName, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  terminal: 'Terminal',
}

/**
 * The age of something the machine reported. A heartbeat snapshot is the only
 * honest "current" an executor screen has, so it renders beside every entry
 * rather than behind a hover; the exact timestamp belongs on the title.
 */
export const executorObservedAge = (timestamp: string, now = Date.now()): string => {
  const elapsedMs = now - new Date(timestamp).getTime()
  if (Number.isNaN(elapsedMs)) return 'at an unreadable time'
  if (elapsedMs < 60_000) return 'just now'
  const minutes = Math.round(elapsedMs / 60_000)
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 48) return `${hours} h ago`
  return `${Math.round(hours / 24)} d ago`
}
