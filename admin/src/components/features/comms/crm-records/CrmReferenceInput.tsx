import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { ClientRecordReferenceSchema } from '@nessie/schemas'
import { useCrmCatalog } from '../../../../facades/comms-crm/profiles'
import {
  crmRecordPath,
  useCrmDirectory,
  type CrmScope,
} from '../../../../facades/comms-crm/records'
import { Input, Select } from '../../../shared/FormControls'
import { QueryState } from '../../../shared/QueryState'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { Row, RowList } from '../../../shared/RowList'
import { EmptyState } from '../../../shared/EmptyState'

/** The shared record picker retains actual object identity and uses the shared cursor trail. */
export const CrmReferenceInput = ({
  scope,
  targets,
  value,
  onChange,
  disabled,
  open,
  onOpen,
  pickerId,
  toggle = true,
}: {
  scope: CrmScope
  targets: string[]
  value: unknown
  onChange: (value: unknown) => void
  disabled?: boolean
  open: boolean
  onOpen: (id: string | null) => void
  pickerId: string
  /** False when the host opens the picker itself, so it draws neither the choice nor its own toggle. */
  toggle?: boolean
}) => {
  const { t } = useTranslation('commsCrm')
  const catalog = useCrmCatalog(scope)
  const options = catalog.data?.objects.filter((object) => targets.includes(object.id)) ?? []
  const [selectedObject, setObject] = useState('')
  const [search, setSearch] = useState('')
  const objectId = options.some((object) => object.id === selectedObject)
    ? selectedObject
    : options.length === 1
      ? options[0]!.id
      : ''
  const parsed = ClientRecordReferenceSchema.safeParse(value)
  const selected = parsed.success ? parsed.data : null
  const list = useCrmDirectory('objects', scope.teamId, search, objectId, {
    prefix: 'reference_',
    enabled: open && Boolean(objectId),
    scope: `${scope.teamId}:${pickerId}:${objectId}:${search}`,
  })
  return (
    <div className="grid gap-3">
      {toggle && selected ? (
        <div className="flex flex-wrap items-center gap-3">
          <Link
            className="text-sm text-[color:var(--lnk)] underline"
            to={crmRecordPath(
              { ...scope, kind: 'objects', objectId: selected.objectId },
              selected.recordId,
            )}
          >
            {selected.displayName || t('profiles.linkedRecord')}
          </Link>
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            disabled={disabled}
            onClick={() => onChange(null)}
            type="button"
          >
            {t('profiles.clear')}
          </button>
        </div>
      ) : null}
      {toggle ? (
        <button
          className="admin-button admin-button-secondary justify-self-start"
          disabled={disabled}
          onClick={() => onOpen(open ? null : pickerId)}
          type="button"
        >
          {t(open ? 'profiles.closePicker' : 'profiles.chooseRecord')}
        </button>
      ) : null}
      {open ? (
        <QueryState errorLabel={t('fields.loadFailed')} loadingLabel={t('loading')} query={catalog}>
          {() => (
            <div className="grid gap-3">
              {options.length > 1 ? (
                <Select
                  aria-label={t('profiles.object')}
                  disabled={disabled}
                  onChange={(event) => setObject(event.target.value)}
                  value={objectId}
                >
                  <option value="">{t('profiles.chooseObject')}</option>
                  {options.map((object) => (
                    <option key={object.id} value={object.id}>
                      {object.label}
                    </option>
                  ))}
                </Select>
              ) : null}
              {objectId ? (
                <>
                  <Input
                    aria-label={t('profiles.searchRecords')}
                    disabled={disabled}
                    type="search"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder={t('profiles.searchRecords')}
                  />
                  <QueryState
                    errorLabel={t('fields.loadFailed')}
                    loadingLabel={t('loading')}
                    query={list.query}
                  >
                    {() =>
                      list.items.length ? (
                        <RowList label={t('profiles.chooseRecord')}>
                          {list.items.map((record) => (
                            <Row
                              key={record.id}
                              title={record.displayName}
                              onClick={() => {
                                if (disabled) return
                                onChange({
                                  objectId: record.objectId,
                                  recordId: record.id,
                                  displayName: record.displayName,
                                })
                                onOpen(null)
                              }}
                            />
                          ))}
                        </RowList>
                      ) : (
                        <EmptyState>{t('profiles.noRecords')}</EmptyState>
                      )
                    }
                  </QueryState>
                  <PaginationFooter
                    canNext={list.canNext}
                    canPrevious={list.canPrevious}
                    label={list.label}
                    page={list.page}
                    pageCount={list.pageCount}
                    pageSize={list.pageSize}
                    onPageChange={list.onPageChange}
                    onPageSizeChange={list.onPageSizeChange}
                  />
                </>
              ) : null}
            </div>
          )}
        </QueryState>
      ) : null}
    </div>
  )
}
