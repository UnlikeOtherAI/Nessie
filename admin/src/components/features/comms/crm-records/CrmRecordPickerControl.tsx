import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Input, Select } from '../../../shared/FormControls'
import { Row, RowList } from '../../../shared/RowList'
import { EmptyState } from '../../../shared/EmptyState'

export type CrmRecordPickerControlProps = {
  disabled?: boolean
  objectId: string
  objects: { id: string; label: string }[]
  onObjectChange: (id: string) => void
  search: string
  onSearchChange: (value: string) => void
  rows: { id: string; title: string; description?: ReactNode; onSelect: () => void }[]
  status?: ReactNode
  pagination?: ReactNode
}

/** The one selector control; adapters own source reads, scope, pagination and exact selection. */
export const CrmRecordPickerControl = ({ disabled, objectId, objects, onObjectChange,
  search, onSearchChange, rows, status, pagination }: CrmRecordPickerControlProps) => {
  const { t } = useTranslation('commsCrm')
  return <div className="grid min-w-0 gap-3">
    {objects.length > 1 ? <Select aria-label={t('profiles.object')} disabled={disabled}
      onChange={event => onObjectChange(event.target.value)} value={objectId}>
      <option value="">{t('profiles.chooseObject')}</option>
      {objects.map(object => <option key={object.id} value={object.id}>{object.label}</option>)}
    </Select> : null}
    {objectId ? <>
      <Input aria-label={t('profiles.searchRecords')} disabled={disabled} type="search" value={search}
        onChange={event => onSearchChange(event.target.value)} placeholder={t('profiles.searchRecords')} />
      <div aria-live="polite" aria-atomic="false">
        {status ?? (rows.length ? <RowList label={t('profiles.chooseRecord')}>
          {rows.map(row => <Row key={row.id} title={row.title} wrapTitle disabled={disabled}
            onClick={() => { if (!disabled) row.onSelect() }}>
            {row.description ? <span className="block break-words text-sm text-[color:var(--tx2)]">
              {row.description}</span> : null}
          </Row>)}
        </RowList> : <EmptyState>{t('profiles.noRecords')}</EmptyState>)}
      </div>
      {!status ? pagination : null}
    </> : null}
  </div>
}
