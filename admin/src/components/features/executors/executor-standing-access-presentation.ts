import type { ExecutorStandingPolicyRow, ExecutorStandingPolicySuspendedReason } from '@nessie/schemas'
import type { TFunction } from 'i18next'
import { userDisplayLabel } from '../../../lib/user-display-label'

import type { PillTone } from '../../primitives/Pill'

export const STANDING_ACCESS_STATE: Record<ExecutorStandingPolicyRow['status'], { key: string; tone: PillTone }> = {
  preparing: { key: 'standing.status.preparing', tone: 'accent' },
  live: { key: 'standing.status.live', tone: 'success' },
  suspended: { key: 'standing.status.suspended', tone: 'warning' },
  ended: { key: 'standing.status.ended', tone: 'muted' },
}

const SUSPENDED_BECAUSE: Record<ExecutorStandingPolicySuspendedReason, string> = {
  trigger_changed: 'standing.reason.triggerChanged',
  descriptor_changed: 'standing.reason.descriptorChanged',
  agent_changed: 'standing.reason.agentChanged',
}

type StateRow = Pick<ExecutorStandingPolicyRow, 'authorName' | 'status' | 'suspendedReason'>

export const standingAccessStateLine = (row: StateRow, t: TFunction<'executors'>): string | null => {
  switch (row.status) {
    case 'suspended': {
      const reason = row.suspendedReason
        ? t(SUSPENDED_BECAUSE[row.suspendedReason])
        : t('standing.reason.fallback')
      return t('standing.state.suspendedLine', { reason, author: userDisplayLabel(row.authorName) })
    }
    case 'preparing':
      return t('standing.state.preparingLine', { author: userDisplayLabel(row.authorName) })
    case 'live':
    case 'ended':
      return null
  }
}

export const standingAccessTicketsLine = (count: number, t: TFunction<'executors'>): string =>
  t('standing.tickets', { count })

export const standingAccessHolderLine = (
  holder: NonNullable<ExecutorStandingPolicyRow['holdingTicket']>,
  t: TFunction<'executors'>,
): string => t(holder.status === 'active' ? 'standing.holder.working' : 'standing.holder.paused')

export const standingAccessTriggerName = (
  row: Pick<ExecutorStandingPolicyRow, 'trigger'>,
  t: TFunction<'executors'>,
): string => row.trigger
  ? t('standing.trigger.named', { name: row.trigger.name })
  : t('standing.trigger.deleted')

export const standingAccessEndCopy = (
  row: Pick<ExecutorStandingPolicyRow, 'authorName' | 'trigger'>,
  t: TFunction<'executors'>,
) => ({
  body: t(row.trigger ? 'standing.end.bodyNamed' : 'standing.end.bodyDeleted', {
    author: userDisplayLabel(row.authorName),
    trigger: row.trigger?.name ?? '',
  }),
  confirmLabel: t('standing.end.confirm'),
  title: t('standing.end.title', { trigger: standingAccessTriggerName(row, t) }),
})
