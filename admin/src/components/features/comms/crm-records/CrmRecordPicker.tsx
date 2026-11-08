import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CrmCatalog, CrmObject, CrmRecord } from '@nessie/schemas'
import { useCrmCatalog } from '../../../../facades/comms-crm/profiles'
import { useCrmDirectory, useCrmIdentity, type CrmScope } from '../../../../facades/comms-crm/records'
import { Input, Select } from '../../../shared/FormControls'
import { QueryState } from '../../../shared/QueryState'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { Row, RowList } from '../../../shared/RowList'
import { EmptyState } from '../../../shared/EmptyState'

export type CrmRecordSelection = {
  object: CrmCatalog['objects'][number]
  record: CrmRecord & Pick<CrmObject, 'provider' | 'teamId' | 'objectId' | 'authorityId' | 'authorityVersion'>
  scope: CrmScope & { kind: 'objects'; objectId: string; authorityId: string; authorityVersion: string }
}

export type CrmRecordPickerProps = {
  scope: CrmScope
  targets: string[]
  disabled?: boolean
  open: boolean
  pickerId: string
  onSelect: (selection: CrmRecordSelection) => void
}

/** Schema-aware selection only. The host owns its chosen value, disclosure and close behavior. */
export const CrmRecordPicker = (props: CrmRecordPickerProps) => {
  const identity = useCrmIdentity()
  const catalog = useCrmCatalog(props.scope)
  const { scope, pickerId, targets } = props
  const fence = JSON.stringify([identity, scope.provider, scope.teamId, scope.authorityId,
    scope.authorityVersion, catalog.data?.authorityId, catalog.data?.authorityVersion,
    catalog.data?.schemaVersion, pickerId, targets])
  return <CrmRecordPickerBody {...props} catalog={catalog} key={fence} />
}

const CrmRecordPickerBody = ({
  scope, targets, disabled, open, pickerId, onSelect, catalog,
}: CrmRecordPickerProps & { catalog: ReturnType<typeof useCrmCatalog> }) => {
  const { t } = useTranslation('commsCrm')
  const source = catalog.data
  const matchesScope = source?.teamId === scope.teamId && source.provider === scope.provider
    && (!scope.authorityId || source.authorityId === scope.authorityId)
    && (!scope.authorityVersion || source.authorityVersion === scope.authorityVersion)
  const options = matchesScope ? source.objects.filter((object) => targets.includes(object.id)) : []
  const [selectedObject, setObject] = useState('')
  const [search, setSearch] = useState('')
  const objectId = options.some((object) => object.id === selectedObject)
    ? selectedObject
    : options.length === 1
      ? options[0]!.id
      : ''
  const list = useCrmDirectory('objects', scope.teamId, search, objectId, {
    prefix: 'reference_',
    enabled: open && Boolean(objectId),
    scope: JSON.stringify([scope.provider, scope.teamId, source?.authorityId,
      source?.authorityVersion, source?.schemaVersion, pickerId, objectId, search]),
  })
  // Directory reads are selected-team reads; never reinterpret a cached row under a new namespace.
  const records = list.items.filter((record) => record.teamId === scope.teamId
    && record.provider === scope.provider && record.objectId === objectId
    && record.authorityId === source?.authorityId && record.authorityVersion === source?.authorityVersion)
    .map((record) => {
      const object = options.find((candidate) => candidate.id === record.objectId)
      return { ...record, values: Object.fromEntries(Object.entries(record.values)
        .filter(([key]) => !record.redactedKeys.includes(key))),
      displayName: object && record.redactedKeys.includes(object.nameField) ? record.id : record.displayName }
    })
  return open ? (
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
                  records.length ? (
                    <RowList label={t('profiles.chooseRecord')}>
                      {records.map((record) => (
                        <Row
                          key={record.id}
                          title={record.displayName}
                          onClick={() => {
                            if (disabled) return
                            const object = options.find((option) => option.id === record.objectId)
                            if (!object) return
                            onSelect({ object, record, scope: {
                              kind: 'objects', provider: record.provider, teamId: record.teamId,
                              objectId: record.objectId, authorityId: record.authorityId,
                              authorityVersion: record.authorityVersion,
                            } })
                          }}
                        />
                      ))}
                    </RowList>
                  ) : (
                    <EmptyState>{t('profiles.noRecords')}</EmptyState>
                  )
                }
              </QueryState>
              {records.length === list.items.length ? <PaginationFooter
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
  ) : null
}
