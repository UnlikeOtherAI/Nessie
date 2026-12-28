import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Input, Select } from '../../../shared/FormControls'
import { Row, RowList } from '../../../shared/RowList'
import { EmptyState } from '../../../shared/EmptyState'
import { FormField } from '../../../shared/FormField'
import { Icon } from '../../../primitives/icons'

export type CrmRecordPickerControlProps = {
  disabled?: boolean
  objectId: string
  objectRequired?: boolean
  objects: { id: string; label: string }[]
  onObjectChange: (id: string) => void
  search: string
  onSearchChange: (value: string) => void
  rows: { id: string; title: string; description?: ReactNode; onSelect: () => void }[]
  status?: ReactNode
  pagination?: ReactNode
  objectLabel?: string
  searchLabel?: string
  empty?: ReactNode
  layout?: (fields: ReactNode, results: ReactNode) => ReactNode
  navigable?: boolean
}

/** The one selector control; adapters own source reads, scope, pagination and exact selection. */
export const CrmRecordPickerControl = ({ disabled, objectId, objectRequired, objects, onObjectChange,
  search, onSearchChange, rows, status, pagination, objectLabel, searchLabel, empty, navigable, layout
}: CrmRecordPickerControlProps) => {
  const { t } = useTranslation('commsCrm')
  const objectControl = <Select aria-label={objectLabel ?? t('profiles.object')} disabled={disabled}
    onChange={event => onObjectChange(event.target.value)} value={objectId}>
    {!objectRequired && <option value="">{t('profiles.chooseObject')}</option>}
    {objects.map(object => <option key={object.id} value={object.id}>{object.label}</option>)}
  </Select>
  const searchControl = <Input aria-label={searchLabel ?? t('profiles.searchRecords')} disabled={disabled} type="search" value={search}
    onChange={event => onSearchChange(event.target.value)} placeholder={searchLabel ?? t('profiles.searchRecords')} />
  const fields = <>
    {objects.length > 1 || objectLabel ? objectLabel ? <FormField className="min-w-0" label={objectLabel}>
      {objectControl}</FormField> : objectControl : null}
    {objectId && (searchLabel ? <FormField className="min-w-0" label={searchLabel}>{searchControl}</FormField> : searchControl)}
  </>
  const results = objectId ? <>
      <div aria-live="polite" aria-atomic="false">
        {status ?? (rows.length ? <RowList label={t('profiles.chooseRecord')}>
          {rows.map(row => <Row key={row.id} title={row.title} wrapTitle disabled={disabled}
            trailing={navigable ? <Icon name="chevronRight" size="sm" /> : undefined}
            onClick={() => { if (!disabled) row.onSelect() }}>
            {row.description ? <span className="block break-words text-sm text-[color:var(--tx2)]">
              {row.description}</span> : null}
          </Row>)}
        </RowList> : <EmptyState>{empty ?? t('profiles.noRecords')}</EmptyState>)}
      </div>
      {!status ? pagination : null}
  </> : null
  return layout ? layout(fields, results) : <div className="grid min-w-0 gap-3">{fields}{results}</div>
}
