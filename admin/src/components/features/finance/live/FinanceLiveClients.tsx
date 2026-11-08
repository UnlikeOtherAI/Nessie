import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FinanceClientCapabilities } from '@nessie/schemas'
import { useFinanceClientCapabilities, useFinanceClientSearch,
  financeFailureState, useFinanceClientAdmission } from '../../../../facades/finance-clients/hooks'
import { financeClientPath, sameFinanceBinding } from '../../../../facades/finance-clients/model'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { CrmRecordPicker } from '../../comms/crm-records/CrmRecordPicker'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { useTabParam } from '../../../../navigation/useTabParam'
import { FinanceClientState } from './FinanceClientState'

type Selection = { fence: string; search: string; cursors: string[] }
type SelectionProps = { selection: Selection; onSelection: (next: Selection) => void }

export const FinanceLiveClients = () => {
  const [selection, setSelection] = useState<Selection>({ fence: '', search: '', cursors: [] })
  const admission = useFinanceClientAdmission()
  const capabilities = useFinanceClientCapabilities()
  const sourceFence = capabilities.data?.state === 'ready' ? JSON.stringify([capabilities.data.binding,
    capabilities.data.roles, capabilities.data.provenance.authorityVersion,
    capabilities.data.provenance.catalogSchemaVersion]) : null
  const refused = capabilities.isError || (capabilities.data && capabilities.data.state !== 'ready')
  useEffect(() => {
    if (sourceFence || refused) setSelection(current => current.fence === (sourceFence ?? '')
      ? current : { fence: sourceFence ?? '', search: '', cursors: [] })
  }, [refused, sourceFence])
  if (!capabilities.data) return <FinanceClientState state={capabilities.isError
    ? financeFailureState(capabilities.error) : 'pending'} retry={capabilities.refetch} />
  if (capabilities.data.state !== 'ready') return <FinanceClientState state={capabilities.data.state}
    retry={capabilities.refetch} />
  const source = capabilities.data
  if (source.binding.teamId !== admission.teamId || source.binding.organizationId !== admission.organizationId)
    return <FinanceClientState state="invalid_route" />
  const fence = sourceFence!
  return <FinanceLivePicker key={fence} source={source} fence={fence} refreshSource={capabilities.refetch}
    selection={selection.fence === fence ? selection : { fence, search: '', cursors: [] }} onSelection={setSelection} />
}

const FinanceLivePicker = ({ source, fence, refreshSource, selection, onSelection }: SelectionProps & {
  source: Extract<FinanceClientCapabilities, { state: 'ready' }>; fence: string; refreshSource: () => unknown
}) => {
  const { t } = useTranslation('finance')
  const [role, setRole] = useTabParam('role', ['business', 'person'] as const, 'business')
  const capability = source.roles.find(item => item.role === role)
  const changeRole = (value: string) => {
    onSelection({ fence, search: '', cursors: [] })
    setRole(value as typeof role)
  }
  if (!capability || capability.state !== 'ready') return <>
    <CrmRecordPicker control={{ objectId: '', objects: source.roles.map(item => ({ id: item.role,
      label: t(`live.roles.${item.role}`) })), onObjectChange: changeRole,
      search: '', onSearchChange: () => undefined, rows: [] }} />
    <FinanceClientState state={capability && capability.state !== 'ready' ? capability.state : 'unsupported'}
      retry={refreshSource} />
  </>
  return <FinanceLiveResults key={JSON.stringify([fence, role])} source={source} fence={fence} role={role}
    objects={source.roles.map(item => ({ id: item.role, label: t(`live.roles.${item.role}`) }))}
    refreshSource={refreshSource} selection={selection} onSelection={onSelection} onRole={changeRole} />
}

const FinanceLiveResults = ({ source, fence, role, objects, onRole, refreshSource, selection, onSelection }:
  SelectionProps & {
  source: Extract<FinanceClientCapabilities, { state: 'ready' }>; fence: string;
  refreshSource: () => unknown;
  role: 'business' | 'person'; objects: { id: string; label: string }[]; onRole: (role: string) => void
}) => {
  const { t } = useTranslation('finance')
  const open = useOpenRoute()
  const { search, cursors } = selection
  const setCursors = (next: string[]) => onSelection({ fence, search, cursors: next })
  const query = useFinanceClientSearch({ role, authorityBindingId: source.binding.authorityBindingId,
    query: search.trim() || undefined, cursor: cursors.at(-1), limit: 25 }, fence)
  const page = query.data
  const matches = page && sameFinanceBinding(page.binding, source.binding)
    && page.provenance.authorityVersion === source.provenance.authorityVersion
    && page.provenance.catalogSchemaVersion === source.provenance.catalogSchemaVersion
    && page.records.every(record => record.reference.authorityBindingId === source.binding.authorityBindingId
      && record.reference.teamId === source.binding.teamId && record.reference.organizationId
        === source.binding.organizationId
      && source.roles.some(item => item.state === 'ready' && item.role === role
        && item.nativeObjectId === record.reference.nativeObjectId && item.schemaVersion === record.schemaVersion))
  const state = query.isError ? financeFailureState(query.error) : page && !matches ? 'source_changed'
    : !page ? 'pending' : null
  return <div className="grid gap-3" data-nessie-private>
    <p>{t('live.searchHint')}</p>
    <CrmRecordPicker control={{ objectId: role, objects, onObjectChange: onRole, search,
      onSearchChange: value => { onSelection({ fence, search: value.slice(0, 200), cursors: [] }) },
      status: state ? <FinanceClientState state={state} retry={() => {
        setCursors([]); refreshSource()
      }} /> : undefined,
      rows: matches ? page.records.map(record => ({ id: record.reference.nativeRecordId,
        title: record.displayName ?? t('live.unnamedClient'),
        description: <>{record.contactFields.flatMap(field => Array.isArray(field.value) ? field.value : [field.value])
          .join(' · ')}<span className="block break-all">{t('live.nativeId')}: {record.reference.nativeRecordId}</span></>,
        onSelect: () => { if (query.canUse()) void open(financeClientPath(record.reference)) },
      })) : [],
      pagination: matches ? <PaginationFooter canNext={Boolean(page.nextCursor)} canPrevious={cursors.length > 0}
        label="" positionLabel={t('live.pageLabel', { page: cursors.length + 1 })} page={cursors.length} pageCount={cursors.length + (page.nextCursor ? 2 : 1)} pageSize={25}
        showPageSize={false} onPageSizeChange={() => undefined} onPageChange={next => {
          if (next < cursors.length) setCursors(cursors.slice(0, -1))
          else if (page.nextCursor) setCursors([...cursors, page.nextCursor!])
        }} /> : null,
    }} />
  </div>
}
