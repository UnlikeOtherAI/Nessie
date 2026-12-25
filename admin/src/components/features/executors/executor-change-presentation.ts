import i18n from '../../../i18n/i18n'
import { executorOperationLabel } from './executor-presentation'

const text = (key: string, values?: Record<string, string>): string =>
  i18n.t(`change.${key}`, { ns: 'executors', ...values, interpolation: { escapeValue: false } })

const LIFECYCLE = new Set(['pause', 'resume', 'revoke', 'remove', 'drain'])

/** Human consequences of the exact structured change that will be confirmed. */
export const executorChangePresentation = (
  change: Record<string, unknown>,
  agentName?: string,
  personName?: string | null,
): { title: string; description: string; action: string; reviewable: boolean } => {
  if (change.kind === 'lifecycle' && typeof change.action === 'string' && LIFECYCLE.has(change.action)) {
    const title = text(`${change.action}.title`)
    return { title, description: text(`${change.action}.description`), action: title, reviewable: true }
  }
  if (change.kind === 'descriptor_review') {
    const half = change.status === 'active' ? 'approve' : 'disable'
    return {
      title: text(`descriptor.${half}Title`),
      description: text(`descriptor.${half}Description`),
      action: text(`descriptor.${half}`), reviewable: true,
    }
  }
  if (['agent_executor_access', 'agent_executor_grant', 'agent_operation_grant'].includes(String(change.kind))) {
    const allowed = change.state === 'allowed'
    let description = text('grant.missing')
    if (agentName) {
      description = text(allowed ? 'grant.allowed' : 'grant.removed', { name: agentName })
      if (typeof change.operationKey === 'string') {
        description += ` ${text('grant.permission', { operation: executorOperationLabel(change.operationKey) })}`
      }
    }
    return {
      title: text(allowed ? 'grant.addTitle' : 'grant.removeTitle'),
      description,
      action: text(allowed ? 'access.allow' : 'access.remove'), reviewable: Boolean(agentName),
    }
  }
  if (change.kind === 'private_assignment') {
    const value = change.action === 'set' ? change.assignment : change.principal
    const assignment = value && typeof value === 'object' ? value as Record<string, unknown> : {}
    const name = assignment.principalKind === 'agent' ? agentName : personName
    const remove = change.action === 'remove'
    const sentence = remove ? 'assignment.lose'
      : assignment.role === 'admin' ? 'assignment.manage' : 'assignment.use'
    return {
      title: text(remove ? 'assignment.removeTitle' : 'assignment.changeTitle'),
      description: name ? text(sentence, { name }) : text('assignment.missing'),
      action: text(remove ? 'access.remove' : 'access.allow'), reviewable: Boolean(name),
    }
  }
  if (change.kind === 'standing_policy') {
    // A trigger's standing machine access: the plain-words card it was prepared
    // with says everything it covers; this names it and what it means.
    const summary = change.summary && typeof change.summary === 'object'
      ? change.summary as { machineLabels?: unknown; triggerName?: unknown }
      : {}
    const labels = Array.isArray(summary.machineLabels)
      ? summary.machineLabels.filter((label): label is string => typeof label === 'string')
      : []
    const machines = new Intl.ListFormat(i18n.language).format(labels)
    const trigger = typeof summary.triggerName === 'string' ? summary.triggerName : null
    return {
      title: text('standing.title'),
      description: agentName && trigger && machines
        ? text('standing.description', { name: agentName, trigger, machines })
        : text('standing.missing'),
      action: text('standing.allow'),
      reviewable: Boolean(agentName && trigger && machines),
    }
  }
  return {
    title: text('unknown.title'), description: text('unknown.description'), action: text('unknown.confirm'),
    reviewable: false,
  }
}
