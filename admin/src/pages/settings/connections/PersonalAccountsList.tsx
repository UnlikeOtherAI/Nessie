import type { AccountRecord } from '@nessie/schemas'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { AccountsList } from '../../../components/features/accounts/AccountsList'
import { QueryState, type QueryStateProps } from '../../../components/shared/QueryState'

export type PersonalAccounts = {
  accounts: AccountRecord[]
  query: QueryStateProps['query']
}

/** Account rows and the ways to connect another account come from independent reads. */
export const PersonalAccountsList = ({ accounts, query, label, empty }: PersonalAccounts & {
  label: string
  empty: ReactNode
}) => {
  const { t } = useTranslation('settingsConnections')
  return <QueryState errorLabel={t('page.accountListError')} loadingLabel={t('page.accountListLoading')} query={query}>
    {() => accounts.length === 0 && empty === null ? null
      : <AccountsList accounts={accounts} empty={empty} label={label} />}
  </QueryState>
}
