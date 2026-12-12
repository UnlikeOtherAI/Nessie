import { FinanceFilterHeader } from '../FinanceFilterHeader'
import { Icon } from '../../../primitives/icons'
import { PageBody } from '../../../shared/PageBody'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useFinanceClientCapabilities, useFinanceClientSearch,
  financeFailureState, useFinanceClientAdmission } from '../../../../facades/finance-clients/hooks'
import { financeClientPath, sameFinanceBinding } from '../../../../facades/finance-clients/model'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { CrmRecordPicker } from '../../comms/crm-records/CrmRecordPicker'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { useTabParam } from '../../../../navigation/useTabParam'
import { FinanceClientState } from './FinanceClientState'

type Selection = { fence: string; search: string; cursors: string[] }

/** Structural controls stay mounted during renewal; protected rows/actions never outlive their lease. */
export const FinanceLiveClients = () => {
  const { t } = useTranslation('finance')
  const [selection, setSelection] = useState<Selection>({ fence: '', search: '', cursors: [] })
  const [role, setRole] = useTabParam('role', ['business', 'person'] as const, 'business')
  const admission = useFinanceClientAdmission()
  const capabilities = useFinanceClientCapabilities()
  const open = useOpenRoute()
  const available = capabilities.data?.state === 'ready' ? capabilities.data : null
  const source = available && available.binding.teamId === admission.teamId
    && available.binding.organizationId === admission.organizationId ? available : null
  const sourceFence = source ? JSON.stringify([source.binding, source.roles,
    source.provenance.authorityVersion, source.provenance.catalogSchemaVersion]) : null
  const refused = capabilities.isError || (capabilities.data && capabilities.data.state !== 'ready')
  useEffect(() => {
    if (sourceFence || refused) setSelection(current => current.fence === (sourceFence ?? '')
      ? current : { fence: sourceFence ?? '', search: '', cursors: [] })
  }, [refused, sourceFence])
  const fence = sourceFence ?? selection.fence
  const { search, cursors } = selection.fence === fence ? selection : { search: '', cursors: [] }
  const capability = source?.roles.find(item => item.role === role)
  const query = useFinanceClientSearch({ role, authorityBindingId: source?.binding.authorityBindingId ?? '',
    query: search.trim() || undefined, cursor: cursors.at(-1), limit: 25 }, fence, capability?.state === 'ready')
  const page = query.data
  const matches = source && page && sameFinanceBinding(page.binding, source.binding)
    && page.provenance.authorityVersion === source.provenance.authorityVersion
    && page.provenance.catalogSchemaVersion === source.provenance.catalogSchemaVersion
    && page.records.every(record => record.reference.authorityBindingId === source.binding.authorityBindingId
      && record.reference.teamId === source.binding.teamId
      && record.reference.organizationId === source.binding.organizationId
      && source.roles.some(item => item.state === 'ready' && item.role === role
        && item.nativeObjectId === record.reference.nativeObjectId && item.schemaVersion === record.schemaVersion))
  const state = available && !source ? 'invalid_route' : capabilities.isError ? financeFailureState(capabilities.error)
    : !capabilities.data ? 'pending' : capabilities.data.state !== 'ready' ? capabilities.data.state
      : !capability ? 'unsupported' : capability.state !== 'ready' ? capability.state
        : query.isError ? financeFailureState(query.error) : page && !matches ? 'source_changed' : !page ? 'pending' : null
  const canUse = () => capabilities.canUse() && query.canUse()
  const setCursors = (next: string[]) => setSelection({ fence, search, cursors: next })
  return <div className="flex h-full min-h-0 min-w-0 flex-col" data-finance-live="picker">
    <CrmRecordPicker control={{ layout: (fields, results) => <>
      <FinanceFilterHeader title={t('live.chooseClient')} leading={<Icon name="credits" size="lg" />}
        onBack={() => { void open('/finance') }}
        filters={<><p>{t('live.searchHint')}</p>{fields}</>}
        count={Number(role !== 'business') + Number(Boolean(search))}
        onClear={() => { setSelection({ fence, search: '', cursors: [] }); setRole('business') }} />
      <PageBody className="[overflow-wrap:anywhere]"><div data-nessie-private>{results}</div></PageBody>
    </>, objectId: role, disabled: !selection.fence,
      objectLabel: t('live.recordType'), searchLabel: t('live.searchClients'), navigable: true,
      empty: t(search.trim() ? 'live.searchEmpty' : 'live.empty'),
      objects: [{ id: 'business', label: t('live.roles.business') }, { id: 'person', label: t('live.roles.person') }],
      onObjectChange: value => {
        setSelection({ fence, search: '', cursors: [] }); setRole(value as typeof role)
      }, search, onSearchChange: value => { setSelection({ fence, search: value.slice(0, 200), cursors: [] }) },
      status: state ? <FinanceClientState state={state} recovery="source"
        retry={() => { setCursors([]); capabilities.refetch() }} /> : undefined,
      rows: matches && !state ? page.records.map(record => ({ id: record.reference.nativeRecordId,
        title: record.displayName ?? t('live.unnamedClient'),
        description: <>{record.contactFields.flatMap(field => Array.isArray(field.value) ? field.value : [field.value])
          .join(' · ')}<span className="block break-all">{t('live.nativeId')}: {record.reference.nativeRecordId}</span></>,
        onSelect: () => { if (canUse()) void open(financeClientPath(record.reference)) },
      })) : [],
      pagination: matches && !state ? <PaginationFooter
        canNext={Boolean(page.nextCursor)} canPrevious={cursors.length > 0}
        label="" positionLabel={t('live.pageLabel', { page: cursors.length + 1 })} page={cursors.length}
        pageCount={cursors.length + (page.nextCursor ? 2 : 1)} pageSize={25} showPageSize={false}
        onPageSizeChange={() => undefined} onPageChange={next => {
          if (!canUse()) return
          if (next < cursors.length) setCursors(cursors.slice(0, -1))
          else if (page.nextCursor) setCursors([...cursors, page.nextCursor])
        }} /> : null,
    }} />
  </div>
}
