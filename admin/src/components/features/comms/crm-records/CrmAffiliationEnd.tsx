import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CrmObject, CrmRecord } from '@nessie/schemas'
import { useCrmAction } from '../../../../facades/comms-crm/records'
import { Input } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { CrmMutationFeedback } from './CrmMutationFeedback'

export const CrmAffiliationEnd = ({ schema, record }: { schema: CrmObject; record: CrmRecord }) => {
  const { t } = useTranslation('commsCrm')
  const [date, setDate] = useState('')
  const [dateError, setDateError] = useState<string | undefined>()
  const action = useCrmAction(schema, () => setDate(''))
  const frozen = action.pending || action.result?.state === 'confirmation'
  const field = schema.fields.find((item) => item.key === 'end_date')
  if (!field || field.readOnly || record.redactedKeys.includes(field.key) || record.values.end_date)
    return null
  return (
    <form
      className="grid gap-3 sm:grid-cols-[1fr_auto]"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        if (!date || frozen) return
        const startDate = typeof record.values.start_date === 'string'
          ? record.values.start_date.slice(0, 10) : undefined
        if (startDate && date < startDate) {
          setDateError(t('profiles.endDateBeforeStart'))
          return
        }
        setDateError(undefined)
        void action.run({
          method: 'patch',
          path: `/records/${encodeURIComponent(record.id)}`,
          body: {
            authorityVersion: schema.authorityVersion,
            schemaVersion: schema.schemaVersion,
            version: record.version,
            values: { end_date: date },
          },
        })
      }}
    >
      <FormField error={dateError} label={t('profiles.endDate')}>
        <Input
          required
          type="date"
          value={date}
          min={typeof record.values.start_date === 'string'
            ? record.values.start_date.slice(0, 10) : undefined}
          onChange={(event) => { setDate(event.target.value); setDateError(undefined) }}
          disabled={frozen}
        />
      </FormField>
      <button
        className="admin-button admin-button-secondary self-end"
        disabled={frozen || !date}
        type="submit"
      >
        {t('profiles.endAffiliation')}
      </button>
      <div className="sm:col-span-2">
        <CrmMutationFeedback action={action} />
      </div>
    </form>
  )
}
