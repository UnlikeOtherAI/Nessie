import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FinanceClientCapabilities, FinanceClientRef, FinanceClientRole } from '@nessie/schemas'
import { useFinanceClientCapabilities, useFinanceClientSearch,
  financeFailureState, useFinanceClientAdmission } from '../../../../facades/finance-clients/hooks'
import { currentFinanceClientPage } from '../../../../facades/finance-clients/model'
import type { CrmRecordPickerControlProps } from '../../comms/crm-records/CrmRecordPickerControl'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { FinanceClientState } from './FinanceClientState'

type Selection = { fence: string; search: string; cursors: string[] }
type Ready = Extract<FinanceClientCapabilities, { state: 'ready' }>

export const financeDirectoryKey = (source: Ready) => JSON.stringify([source.binding, source.roles,
  source.provenance.authorityVersion, source.provenance.catalogSchemaVersion])

/** Keep one directory for the client page, document parties and filters. Only the destination differs. */
export const useFinanceClientDirectory = (role: FinanceClientRole, setRole: (value: FinanceClientRole) => void,
  choose: (reference: FinanceClientRef, fence: string) => void, personOnly = false) => {
  const { t } = useTranslation('finance')
  const [selection, setSelection] = useState<Selection>({ fence: '', search: '', cursors: [] })
  const admission = useFinanceClientAdmission()
  const capabilities = useFinanceClientCapabilities()
  const available = capabilities.data?.state === 'ready' ? capabilities.data : null
  const source = available && available.binding.teamId === admission.teamId
    && available.binding.organizationId === admission.organizationId ? available : null
  const sourceFence = source ? financeDirectoryKey(source) : null
  const refused = capabilities.isError || Boolean(capabilities.data && !source)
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
  const matches = source && page && currentFinanceClientPage(role, source, page)
  const state = available && !source ? 'source_changed' : capabilities.isError ? financeFailureState(capabilities.error)
    : !capabilities.data ? 'pending' : capabilities.data.state !== 'ready' ? capabilities.data.state
      : !capability ? 'unsupported' : capability.state !== 'ready' ? capability.state
        : query.isError ? financeFailureState(query.error) : page && !matches ? 'source_changed' : !page ? 'pending' : null
  const canUse = () => capabilities.canUse() && query.canUse()
  const setCursors = (next: string[]) => setSelection({ fence, search, cursors: next })
  // Expired or superseded page tokens cannot be retried against a refreshed directory.
  const restart = () => { setCursors([]); capabilities.refetch() }
  const control: CrmRecordPickerControlProps = {
    objectId: role, disabled: !selection.fence, objectRequired: true,
    objectLabel: t('live.recordType'), searchLabel: t('live.searchClients'),
    empty: t(search.trim() ? 'live.searchEmpty' : 'live.empty'),
    objects: [
      ...(personOnly ? [] : [{ id: 'business', label: t('live.roles.business') }]),
      { id: 'person', label: t('live.roles.person') },
    ],
    onObjectChange: value => {
      if (value !== 'person' && value !== 'business') return
      if (personOnly && value !== 'person') return
      setSelection({ fence, search: '', cursors: [] })
      setRole(value)
    },
    search, onSearchChange: value => setSelection({ fence, search: value.slice(0, 200), cursors: [] }),
    status: state ? <FinanceClientState state={state} recovery="source" retry={restart} chooseAgain={restart} /> : undefined,
    rows: matches && !state ? page.records.map(record => ({ id: record.reference.nativeRecordId,
      title: record.displayName ?? t('live.unnamedClient'),
      description: <>{record.contactFields.flatMap(field => Array.isArray(field.value) ? field.value : [field.value])
        .join(' · ')}<span className="block break-all">{t('live.nativeId')}: {record.reference.nativeRecordId}</span></>,
      onSelect: () => { if (canUse()) choose(record.reference, fence) },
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
  }
  return { admission, capabilities, source, sourceFence, control, restart }
}
