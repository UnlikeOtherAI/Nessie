import i18n from '../../../i18n/i18n'
import type { ExecutorCodingAgentName, ExecutorRecordResponse } from '@nessie/schemas'

// One reading of an executor's scope, shared by the list row, the detail
// header and anything else that names it. Its status is read the same way
// everywhere through `computerStatusSentence` (lib/status-sentences.ts): it
// used to be spelled twice, so the same machine read "online" in green on one
// screen and in grey on the other.

export const executorScopeLabel = (executor: ExecutorRecordResponse): string =>
  i18n.t(executor.sharedWithTeam ? 'list.scopeShared' : executor.scope.kind === 'private'
    ? 'list.scopePersonal' : executor.scope.kind === 'project' ? 'list.scopeProject' : 'list.scopeOrganisation', { ns: 'executors' })

/** Use the same ownership/sharing label in inventory and the detail header. */
export const executorScopeSummary = (executor: ExecutorRecordResponse): string =>
  i18n.t('list.scopeSummary', { ns: 'executors', scope: executorScopeLabel(executor) })

export const executorProfilesLabel = (executor: ExecutorRecordResponse): string =>
  executor.profiles.map((profile) => ({
    workspace_sandbox: i18n.t('list.profileFiles', { ns: 'executors' }),
    coding_session: i18n.t('list.profileCoding', { ns: 'executors' }),
    connected_browser: i18n.t('list.profileBrowser', { ns: 'executors' }),
  })[profile]).join(', ') || i18n.t('list.waitingCapabilities', { ns: 'executors' })

/** A computer operation as a person names it, in their language; a key this build does not know is shown as is. */
export const executorOperationLabel = (key: string): string =>
  i18n.t(`operations.${key}`, { ns: 'executors', defaultValue: key })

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
