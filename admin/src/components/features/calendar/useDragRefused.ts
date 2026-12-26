import { useTranslation } from 'react-i18next'

import { formErrorMessage } from '../../../facades/forms/form-errors'
import { claimError } from '../../../lib/claimed-errors'
import { useToasts } from '../../../providers/ToastProvider'

/**
 * Says that a drag was not saved. What was dragged is back where it was, which
 * may be anywhere on a long page, so a toast names it instead of a line at the top.
 */
export const useDragRefused = () => {
  const { t } = useTranslation('calendarPlan')
  const { pushToast } = useToasts()
  return (title: string) => (error: unknown) => {
    claimError(error)
    pushToast({ title, body: formErrorMessage(error, t('problem.failed')) })
  }
}
