import type { CommsCustomerKey } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { useCustomerFields } from '../../../facades/comms-crm/customer-fields'
import { FormError } from '../../shared/FormActions'
import { KeyValueList } from '../../shared/KeyValueList'

/** Live provider values, independently readable and never a local profile. */
export const CustomerFields = ({ recordKey }: { recordKey: CommsCustomerKey }) => {
  const { t } = useTranslation('commsCrm')
  const query = useCustomerFields(recordKey, true)
  const fields = query.isSuccess ? query.data.fields : []
  return (
    <section className="grid gap-3">
      <h2 className="text-sm font-semibold text-[color:var(--tx)]">{t('import.recordProperties')}</h2>
      {query.isLoading ? <p className="text-sm text-[color:var(--tx3)]" role="status">{t('import.loadingFields')}</p> : null}
      <FormError>{query.isError ? t('import.fieldsFailed') : undefined}</FormError>
      {query.isError ? <button className="admin-button admin-button-secondary justify-self-start"
        onClick={() => void query.refetch()} type="button">{t('import.retry')}</button> : null}
      {fields.length ? <KeyValueList layout="grid" items={fields.map((field) => ({
        label: field.label,
        value: <span className="whitespace-pre-wrap break-words">{field.values.join('; ')}</span>,
      }))} /> : null}
      {query.isSuccess && !fields.length ? <p className="text-sm text-[color:var(--tx3)]">{t('import.noFields')}</p> : null}
    </section>
  )
}
