import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { useContactLists } from '../../../../facades/comms-contact-lists/hooks'
import { QueryState } from '../../../shared/QueryState'

/** Both the draft row and New batch show the list size before the person chooses an audience. */
export const BatchListChoices = ({ children, query, allowEmpty }: {
  children: (options: ReactNode) => ReactNode
  query: ReturnType<typeof useContactLists>
  allowEmpty: boolean
}) => {
  const { t } = useTranslation('commsOutreach')
  return (
    <QueryState className="py-2" errorLabel={t('recipients.loadFailed')} loadingLabel={t('recipients.loading')}
      query={query} retryLabel={t('new.retryLists')}>
      {() => children(<>
        {allowEmpty && <option value="">{t('new.chooseList')}</option>}
        {query.data?.map((row) => (
          <option key={row.id} value={row.id}>{t('new.listOption', { name: row.name, people: row.count })}</option>
        ))}
      </>)}
    </QueryState>
  )
}
