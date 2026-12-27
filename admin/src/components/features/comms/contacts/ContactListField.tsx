import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { useContactLists } from '../../../../facades/comms-contact-lists/hooks'
import { Skeleton } from '../../../primitives/Skeleton'
import { FormField } from '../../../shared/FormField'
import { Select } from '../../../shared/FormControls'
import { QueryState } from '../../../shared/QueryState'

export type ContactListsRead = ReturnType<typeof useContactLists>

export const ContactListsError = ({ query }: { query: ContactListsRead }) => {
  const { t } = useTranslation('comms')
  if (!query.isError) return null
  return <QueryState className="py-2" errorLabel={t('contactLists.loadFailed')}
    loadingLabel={t('contactLists.loading')} query={query}>{() => null}</QueryState>
}

/** An unanswered list read must never select a new list or clear a campaign's audience. */
export const ContactListField = ({
  children, disabled, help, label, onChange, query, required = false, value,
}: {
  children: ReactNode
  disabled: boolean
  help: string
  label: string
  onChange: (value: string) => void
  query: ContactListsRead
  required?: boolean
  value: string
}) => {
  const { t } = useTranslation('comms')
  if (query.isPending) return <Skeleton count={1} label={t('contactLists.loading')} variant="list" />
  if (query.isError) return <ContactListsError query={query} />
  return (
    <FormField help={help} label={label} required={required}>
      <Select disabled={disabled} onChange={(event) => onChange(event.target.value)} value={value}>
        {children}
      </Select>
    </FormField>
  )
}
