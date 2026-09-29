import type { CommsCustomerImportBatch } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { Notice } from '../../../primitives/Notice'
import { FormActions } from '../../../shared/FormActions'

export const ImportReviewStep = ({ batch, busy, onBack, onImport, onValidate }: {
  batch: CommsCustomerImportBatch
  busy: boolean
  onBack: () => void
  onImport: () => Promise<void>
  onValidate: () => Promise<void>
}) => {
  const { t } = useTranslation('commsCrm')
  const properties = batch.mappings.flatMap(({ destination }) => destination.kind === 'new' ? [destination.label] : [])
  return (
    <div className="grid gap-4">
      <p className="text-sm text-[color:var(--tx2)]">{t('import.readySummary', { count: batch.counts.total })}</p>
      {properties.length ? <Notice tone="info">{t('import.prepareProperties', { properties: properties.join(', ') })}</Notice> : null}
      <p className="text-sm text-[color:var(--tx3)]">{t('import.validationOptional')}</p>
      <button className="admin-button admin-button-secondary justify-self-start" disabled={busy}
        onClick={() => void onValidate()} type="button">{t(busy ? 'import.working' : 'import.validate')}</button>
      <FormActions>
        <button className="admin-button admin-button-secondary" disabled={busy} onClick={onBack} type="button">{t('import.editMappings')}</button>
        <button className="admin-button admin-button-primary" disabled={busy} onClick={() => void onImport()} type="button">
          {t(busy ? 'import.working' : 'import.start')}
        </button>
      </FormActions>
    </div>
  )
}
