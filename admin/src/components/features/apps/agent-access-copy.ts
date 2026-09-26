import { appText } from './app-i18n'
import type {
  AgentAccessCounts,
  AgentAccessList,
  AgentAccessRow,
  AgentAccessRowState,
  AppAccessControl,
} from './agent-access-view'

const rowIsAllowed = (row: AgentAccessRow): boolean =>
  row.state !== 'none' || row.openUsableCount > 0

export type AppAccessNotice = {
  body: string
  /** An in-product doorway to the screen that resolves the notice, if there is one. */
  href: string | null
  hrefLabel: string | null
}

/**
 * A notice earns its place by naming the next action, or by naming what the
 * control on screen does *not* cover. "You are not an owner" does neither, so
 * `owner-only` and `not-connected` say nothing here — the read-only list and
 * the empty state already carry those.
 */
export const appAccessNotice = (
  control: AppAccessControl,
  toolsHref: (connectionId: string) => string,
): AppAccessNotice | null => {
  switch (control.kind) {
    case 'awaiting-review':
      return {
        body: appText('agentAccess.waitingReview'),
        href: toolsHref(control.connectionId),
        hrefLabel: appText('agentAccess.reviewCapabilities'),
      }
    case 'no-capabilities':
      return {
        body: appText('agentAccess.noCapabilities'),
        href: null,
        hrefLabel: null,
      }
    case 'manageable':
      // A second connection can still be waiting for review while this one
      // has switchable rows. Keep its review doorway visible rather than
      // letting the usable account imply every connected scope is callable.
      if (control.waiting > 0 && control.waitingConnectionId) {
        return {
          body: appText('agentAccess.waitingCount', { count: control.waiting }),
          href: toolsHref(control.waitingConnectionId),
          hrefLabel: appText('agentAccess.reviewCapabilities'),
        }
      }
      // Silent when every row is switchable; otherwise the count is the only
      // thing that keeps the switches below from over-claiming.
      return control.open.length === 0
        ? null
        : {
          body: appText('agentAccess.openAndGrantable', { open: control.open.length, grantable: control.tools.length }),
          href: null,
          hrefLabel: null,
        }
    case 'open-to-everyone':
      if (control.waiting > 0 && control.waitingConnectionId) {
        return {
          body: appText('agentAccess.waitingCount', { count: control.waiting }),
          href: toolsHref(control.waitingConnectionId),
          hrefLabel: appText('agentAccess.reviewCapabilities'),
        }
      }
      return {
        body: appText('agentAccess.openToAll', { count: control.openCount }),
        href: null,
        hrefLabel: null,
      }
    default:
      return null
  }
}

export const summarise = (counts: AgentAccessCounts): string => {
  if (counts.openCount > 0) {
    const usable = counts.grantedCount + counts.openUsableCount
    return appText('agentAccess.canUseOpen', { usable, total: counts.toolCount + counts.openCount, open: counts.openCount })
  }
  if (counts.state === 'none') return appText('agentAccess.noAccess')
  if (counts.state === 'partial') {
    return appText('agentAccess.canUseSome', { granted: counts.grantedCount, total: counts.toolCount })
  }
  return counts.toolCount === 1
    ? appText('agentAccess.canUseOne')
    : appText('agentAccess.canUseAll', { count: counts.toolCount })
}

/**
 * An agent can hold every allow and still not reach the app: the connection's
 * install scope is a ceiling the policy never lifts. Saying so is the whole
 * point of keeping the server's `agentsWithAccess` beside the policy — the
 * switch answers "is it allowed", and only the server answers "can it".
 */
export const noteFor = (input: {
  hasAccess: boolean
  openUsableCount: number
  state: AgentAccessRowState
}): string | null => {
  if (input.hasAccess) return null
  if (input.state === 'none' && input.openUsableCount === 0) return null
  return appText('agentAccess.allowedNoAccount')
}

export const agentAccessHeadline = (list: AgentAccessList): string => {
  if (list.mode === 'observed') {
    const count = list.rows.length
    return appText('agentAccess.agentsCanUse', { count })
  }
  const allowed = list.rows.filter(rowIsAllowed).length
  return appText('agentAccess.agentsAllowed', { allowed, total: list.rows.length })
}

export const agentAccessToggleLabel = (row: AgentAccessRow, appName: string): string =>
  row.state === 'none'
    ? appText('agentAccess.letUse', { agent: row.name, app: appName })
    : appText('agentAccess.removeAccess', { agent: row.name, app: appName })

/**
 * The consequence of the control, at the foot of the list. The managed wording
 * says what an unchecked row means, because "why can't my agent see this tool?"
 * is the support question this tab exists to pre-answer — and where some rows
 * need no grant, an unchecked row does *not* mean nothing, so it says that
 * instead of the reassuring version that would be false.
 */
const CHANGE_TIMING = appText('agentAccess.changeTiming')

export const agentAccessConsequence = (list: AgentAccessList): string => {
  if (list.mode === 'observed') {
    return appText('agentAccess.observedConsequence')
  }
  if (list.rows.some((row) => row.openCount > 0)) {
    return appText('agentAccess.openConsequence', { timing: CHANGE_TIMING })
  }
  return appText('agentAccess.deniedConsequence', { timing: CHANGE_TIMING })
}

export const agentAccessWriteFailure = (input: {
  landed: number
  reason: string
  total: number
}): string => {
  if (input.landed === 0) return input.reason
  return appText('agentAccess.partialWrite', { landed: input.landed, total: input.total, reason: input.reason })
}
