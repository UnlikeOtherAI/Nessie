import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { QueryState } from '../../shared/QueryState'

/**
 * A part of the Calendar while it is read, or could not be. An answer already
 * on screen stays while it is read again.
 */
export const CalendarProblem = ({ query, children }: {
  query: { data?: unknown; isError: boolean; isLoading: boolean; refetch: () => unknown }
  children: ReactNode
}) => {
  const { t } = useTranslation('calendarPlan')
  if (query.data) return <>{children}</>
  return (
    <QueryState errorLabel={t('error')} loadingLabel={t('loading')} query={query}>
      {() => null}
    </QueryState>
  )
}
