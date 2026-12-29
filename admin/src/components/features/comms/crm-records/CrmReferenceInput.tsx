import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { ClientRecordReferenceSchema } from '@nessie/schemas'
import { useCrmCatalog } from '../../../../facades/comms-crm/profiles'
import {
  crmRecordPath,
  useCrmPickerDirectory,
  type CrmScope,
} from '../../../../facades/comms-crm/records'
import { Input, Select } from '../../../shared/FormControls'
import { QueryState } from '../../../shared/QueryState'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { Row, RowList } from '../../../shared/RowList'
import { EmptyState } from '../../../shared/EmptyState'
import { FormField } from '../../../shared/FormField'
import { Notice } from '../../../primitives/Notice'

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
  chooseLabel,
  variant = 'field',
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
  /** A relationship can name the required record type without changing other field pickers. */
  chooseLabel?: string
  variant?: 'field' | 'relationship'
}) => {
  const { t } = useTranslation('commsCrm')
  const catalog = useCrmCatalog(scope)
  const options = catalog.data?.objects.filter((object) => targets.includes(object.id)) ?? []
  const [selectedObject, setObject] = useState('')
  const [search, setSearch] = useState('')
  const toggleRef = useRef<HTMLButtonElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const objectRef = useRef<HTMLSelectElement>(null)
  const objectId = options.some((object) => object.id === selectedObject)
    ? selectedObject
    : options.length === 1
      ? options[0]!.id
      : ''
  const parsed = ClientRecordReferenceSchema.safeParse(value)
  const selected = parsed.success ? parsed.data : null
  const relationship = variant === 'relationship'
  const selectedName = selected?.displayName || t('profiles.linkedRecord')
  const selectedLabel = selected && relationship && targets.length > 1 ? t('profiles.recordWithType', {
    name: selectedName,
    object: options.find(object => object.id === selected.objectId)?.label ?? t('profiles.unknownRecordType'),
  }) : selectedName
  const searchLabel = relationship ? t('profiles.searchRecordType', {
    object: options.find(object => object.id === objectId)?.label ?? t('profiles.unknownRecordType'),
  }) : t('profiles.searchRecords')
  const list = useCrmPickerDirectory(scope.teamId, objectId, search, open,
    `${scope.teamId}:${pickerId}:${objectId}:${search}`)
  const records = list.items.filter(record => record.objectId === objectId
    && record.teamId === scope.teamId && record.provider === scope.provider
    && (!scope.authorityId || record.authorityId === scope.authorityId))
  const closePicker = () => {
    onOpen(null)
    requestAnimationFrame(() => toggleRef.current?.focus())
  }
  const objectControl = <Select ref={objectRef}
    aria-label={relationship ? undefined : t('profiles.object')} disabled={disabled}
    onChange={event => setObject(event.target.value)} value={objectId}>
    <option value="">{t('profiles.chooseObject')}</option>
    {options.map(object => <option key={object.id} value={object.id}>{object.label}</option>)}
  </Select>
  useEffect(() => {
    if (!open) return undefined
    const frame = requestAnimationFrame(() => (searchRef.current ?? objectRef.current)?.focus())
    return () => cancelAnimationFrame(frame)
  }, [open, objectId])
  return (
    <div className="grid gap-3" onKeyDown={event => {
      if (open && event.key === 'Escape') {
        event.stopPropagation(); closePicker()
      }
    }}>
      {toggle && selected && relationship && !open ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="min-w-0 break-words text-sm">{selectedLabel}</p>
          <button className="admin-button admin-button-secondary admin-button-compact"
            disabled={disabled} onClick={() => onOpen(pickerId)} ref={toggleRef} type="button">
            {t('profiles.changeRecord')}
          </button>
        </div>
      ) : toggle && selected && !relationship ? (
        <div className="flex flex-wrap items-center gap-3">
          <Link
            className="text-sm text-[color:var(--lnk)] underline"
            to={crmRecordPath(
              { ...scope, kind: 'objects', objectId: selected.objectId },
              selected.recordId,
            )}
          >
            {selectedName}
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
      {toggle && (!relationship || (!open && !selected)) ? (
        <button
          className="admin-button admin-button-secondary justify-self-start"
          disabled={disabled}
          ref={toggleRef}
          aria-expanded={open}
          onClick={() => onOpen(open ? null : pickerId)}
          type="button"
        >
          {open ? t('profiles.closePicker') : selected && chooseLabel
            ? t('profiles.changeRecord') : chooseLabel ?? t('profiles.chooseRecord')}
        </button>
      ) : null}
      {open ? (
        <QueryState errorLabel={t('fields.loadFailed')} loadingLabel={t('loading')} query={catalog}>
          {() => (
            <div className="grid gap-3">
              {options.length > 1 ? (
                relationship ? <FormField label={t('profiles.chooseRelationshipRecordType')}>
                  {objectControl}
                </FormField> : objectControl
              ) : null}
              {relationship && options.some((option, index) =>
                options.findIndex(other => other.label === option.label) !== index) ? (
                  <Notice tone="warning">{t('profiles.indistinguishableRecordTypes')}</Notice>
              ) : null}
              {objectId ? (
                <>
                  <Input
                    ref={searchRef}
                    aria-label={searchLabel}
                    disabled={disabled}
                    type="search"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder={searchLabel}
                  />
                  <QueryState
                    errorLabel={t('assignment.searchFailed')}
                    loadingLabel={t('loading')}
                    query={list.status}
                  >
                    {() =>
                      records.length ? (
                        <RowList label={t('profiles.chooseRecord')}>
                          {records.map((record) => (
                            <Row
                              key={record.id}
                              title={record.displayName}
                              disabled={disabled}
                              onClick={() => {
                                if (disabled) return
                                onChange({
                                  objectId: record.objectId,
                                  recordId: record.id,
                                  displayName: record.displayName,
                                })
                                closePicker()
                              }}
                            />
                          ))}
                        </RowList>
                      ) : (
                        <EmptyState>{t('profiles.noRecords')}</EmptyState>
                      )
                    }
                  </QueryState>
                  {!list.status.isError && !list.status.isLoading ? <PaginationFooter
                    canNext={list.canNext}
                    canPrevious={list.canPrevious}
                    label={list.label}
                    page={list.page}
                    pageCount={list.pageCount}
                    pageSize={list.pageSize}
                    onPageChange={list.onPageChange}
                    onPageSizeChange={list.onPageSizeChange}
                  /> : null}
                </>
              ) : null}
            </div>
          )}
        </QueryState>
      ) : null}
      {toggle && relationship && open ? (
        <button className="admin-button admin-button-secondary justify-self-start"
          disabled={disabled} onClick={closePicker} type="button">{t('fields.cancel')}</button>
      ) : null}
    </div>
  )
}
