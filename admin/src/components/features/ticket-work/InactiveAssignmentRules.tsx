import type { InactiveAssignmentRule } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { Icon } from '../../primitives/icons'
import { inactiveTicketRuleLabel } from './ticket-work-presentation'

export const InactiveAssignmentRules = ({ rules }: { rules?: readonly InactiveAssignmentRule[] | undefined }) => {
  const { t } = useTranslation('triggers')
  return rules?.map((rule) => (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-xs" data-testid="inactive-assignment-rule" key={rule.id}>
      <Icon className="text-[color:var(--danger-text)]" name="x" size="xs" />
      <span className="min-w-0 break-words">
        {rule.name} · {t(inactiveTicketRuleLabel(rule))}
      </span>
    </span>
  ))
}
