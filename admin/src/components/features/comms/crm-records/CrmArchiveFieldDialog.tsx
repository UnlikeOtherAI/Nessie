import { useTranslation } from 'react-i18next'
import type { CrmObject, CrmField } from '@nessie/schemas'
import { useCrmAction } from '../../../../facades/comms-crm/records'
import { Dialog } from '../../../shared/Dialog'
import { CrmMutationFeedback } from './CrmMutationFeedback'

export const CrmArchiveFieldDialog = ({ schema, field,
  onClose }: { schema: CrmObject; field: CrmField; onClose: () => void }) => {
  const { t } = useTranslation('commsCrm')
  const action = useCrmAction(schema, onClose)
  return <Dialog dismissDisabled={action.pending} onClose={onClose} open title={t('fields.archiveTitle',
    { name: field.label })}>
    <div className="grid gap-4">
      <p className="text-sm text-[color:var(--tx2)]">{t('fields.archiveHelp')}</p>
      <CrmMutationFeedback action={action} />
      <div className="flex justify-end gap-2">
        <button className="admin-button admin-button-secondary" disabled={action.pending} onClick={onClose} type="button">{t('fields.cancel')}</button>
        <button className="admin-button admin-button-primary" disabled={action.pending
          || action.result?.state === 'confirmation'} onClick={() => void action.run({
          method: 'post', path: `/fields/${encodeURIComponent(field.key)}/archive`,
          body: { authorityVersion: schema.authorityVersion, schemaVersion: schema.schemaVersion, confirmed: true },
        })} type="button">{t('fields.archive')}</button>
      </div>
    </div>
  </Dialog>
}
