import type { ApprovalRequestRecord } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { formatRelativeTime } from '../../../i18n/formatters'
import { useActorNames } from '../../shared/ActorName'

/**
 * Who answered a request and when, in the words the DeepCRM card already uses.
 * Nothing for a request nobody answered: its status alone says it expired.
 */
export const ApprovalDecisionLine = ({ approval }: { approval: ApprovalRequestRecord }) => {
  const { i18n, t } = useTranslation('deepCrm')
  const resolveActor = useActorNames()
  if (!approval.resolverId || !approval.resolvedAt
    || (approval.status !== 'approved' && approval.status !== 'rejected')) return null
  const resolver = resolveActor('user', approval.resolverId)
  return (
    <p className="mt-1 text-xs text-[color:var(--tx3)]" data-testid="approval-gate-decision">
      {t(approval.status === 'approved' ? 'approval.approvedBy' : 'approval.rejectedBy', {
        name: resolver.named ? resolver.name : t('approval.someone'),
        when: formatRelativeTime(approval.resolvedAt, i18n.language),
      })}
    </p>
  )
}
