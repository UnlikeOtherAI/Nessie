import type { AgentTodoStepRecord } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { Icon } from '../../../primitives/icons'

export const TodoStepMark = ({ status }: { status: AgentTodoStepRecord['status'] }) => {
  const { t } = useTranslation('channels')
  const label = t(`todo.mark.${status}`)
  // The mark says the state in words to assistive technology; colour is only
  // its second voice.
  return (
    <span aria-label={label} className="todo-card-mark" data-status={status} role="img" title={label}>
      {status === 'completed' ? <Icon name="check" size="sm" />
        : status === 'running' ? <Icon className="motion-safe:animate-spin" name="loader" size="sm" />
          : status === 'failed' ? <Icon name="circleAlert" size="sm" />
            : status === 'skipped' ? <Icon name="minus" size="sm" />
              : <span className="todo-card-ring" />}
    </span>
  )
}
