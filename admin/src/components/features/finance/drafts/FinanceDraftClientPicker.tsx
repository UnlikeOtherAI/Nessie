import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FinanceClientCapabilities, FinanceClientRecord, FinanceClientRef, FinanceClientRole } from '@nessie/schemas'
import { useFinanceClientAdmission, useFinanceClientCapabilities, useFinanceClientSearch,
  useFinanceClientResolution, financeFailureState } from '../../../../facades/finance-clients/hooks'
import { useFinanceClientCreateAdmission } from '../../../../facades/finance-clients/create-admission'
import { sameFinanceBinding, currentFinanceClient } from '../../../../facades/finance-clients/model'
import { readTeamContentContext, isCurrentTeamContent } from '../../../../lib/team-content-context'
import { CrmRecordPicker } from '../../comms/crm-records/CrmRecordPicker'
import { CreateCrmRecordDialog } from '../../comms/crm-records/CreateCrmRecordDialog'
import { Dialog } from '../../../shared/Dialog'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { FinanceClientState } from '../live/FinanceClientState'

type Ready = Extract<FinanceClientCapabilities, { state: 'ready' }>
const partyChoices = { billTo: 'drafts.chooseBillTo', payer: 'drafts.choosePayer', deliveryContact: 'drafts.chooseDeliveryContact' } as const
export const FinanceDraftClientPicker = ({ personOnly, slot, beforeCover, onSelect, onClose }: {
  personOnly?: boolean
  onSelect: (client: FinanceClientRecord) => void;
  onClose: () => void
} & ({ slot: 'filter'; beforeCover?: never } | { slot?: keyof typeof partyChoices; beforeCover: () => Promise<void> })) => {
  const { t } = useTranslation('finance')
  const admission = useFinanceClientAdmission()
  const capabilities = useFinanceClientCapabilities()
  const [role, setRole] = useState<FinanceClientRole>(personOnly ? 'person' : 'business')
  const [search, setSearch] = useState('')
  const [cursors, setCursors] = useState<string[]>([])
  const [candidate, setCandidate] = useState<{ reference: FinanceClientRef; fence: string } | null>(null)
  const [creating, setCreating] = useState<Ready | null>(null)
  const [storageError, setStorageError] = useState(false)
  const context = useRef(readTeamContentContext())
  const live = useRef({ identity: admission.identity, mounted: true })
  live.current.identity = admission.identity
  useEffect(() => { const state = live.current; state.mounted = true; return () => { state.mounted = false } }, [])
  const source = capabilities.data?.state === 'ready'
    && capabilities.data.binding.organizationId === admission.organizationId
    && capabilities.data.binding.teamId === admission.teamId ? capabilities.data : null
  const fence = source ? JSON.stringify([source.binding, source.roles, source.provenance.authorityVersion,
    source.provenance.catalogSchemaVersion]) : ''
  const createAdmission = useFinanceClientCreateAdmission(beforeCover ? source : null, role)
  const capability = source?.roles.find(item => item.role === role)
  const page = useFinanceClientSearch({ authorityBindingId: source?.binding.authorityBindingId ?? '', role,
    query: search.trim() || undefined, cursor: cursors.at(-1), limit: 25 }, fence, capability?.state === 'ready')
  const current = page.data && source && sameFinanceBinding(page.data.binding, source.binding)
    && page.data.provenance.authorityVersion === source.provenance.authorityVersion
    && page.data.provenance.catalogSchemaVersion === source.provenance.catalogSchemaVersion
  const error = capabilities.isError ? financeFailureState(capabilities.error) : !capabilities.data ? 'pending'
    : capabilities.data.state !== 'ready' ? capabilities.data.state : !capability ? 'unsupported'
      : capability.state !== 'ready' ? capability.state : page.isError ? financeFailureState(page.error)
        : !current ? 'pending' : null
  if (creating) {
    const identity = admission.identity
    const nativeRole = creating.roles.find(item => item.role === role && item.state === 'ready')
    const nativeObjectId = nativeRole?.state === 'ready' ? nativeRole.nativeObjectId : undefined
    return <CreateCrmRecordDialog kind="objects" scope={{ kind: 'objects', provider: creating.binding.provider,
      teamId: creating.binding.teamId, authorityId: creating.binding.authorityId,
      authorityVersion: creating.provenance.authorityVersion,
      objectId: nativeObjectId }}
      initialName={search} onClose={() => setCreating(null)} onCreated={(id, scope) => {
        if (!live.current.mounted || live.current.identity !== identity
          || !isCurrentTeamContent(context.current)) return
        setCreating(null)
        if (scope.provider !== creating.binding.provider || scope.teamId !== creating.binding.teamId
          || scope.authorityId !== creating.binding.authorityId || scope.objectId !== nativeObjectId) return
        setCandidate({ reference: { organizationId: creating.binding.organizationId, teamId: scope.teamId,
          provider: creating.binding.provider, authorityBindingId: creating.binding.authorityBindingId,
          nativeObjectId: scope.objectId!, nativeRecordId: id }, fence: JSON.stringify([creating.binding,
            creating.roles, creating.provenance.authorityVersion, creating.provenance.catalogSchemaVersion]) })
      }} />
  }
  return <Dialog title={t(slot === 'filter' ? 'live.chooseAgain' : partyChoices[slot ?? (personOnly ? 'deliveryContact' : 'billTo')])} onClose={onClose} open size="lg">
    <div className="grid min-w-0 gap-4 [overflow-wrap:anywhere]" data-nessie-private>
      {storageError ? <p role="alert">{t('drafts.states.storage')}</p> : null}
      {candidate && source ? <ResolveSelection reference={candidate.reference} source={source}
        onSelect={client => { if (capabilities.canUse()) onSelect(client) }} /> : <CrmRecordPicker control={{
        objectId: role, objects: (personOnly ? ['person'] : ['business', 'person']).map(value => ({
          id: value, label: value === 'person' ? t('live.roles.person') : t('live.roles.business') })),
        objectLabel: t('live.recordType'), searchLabel: t('live.searchClients'),
        empty: t(search.trim() ? 'live.searchEmpty' : 'live.empty'),
        onObjectChange: value => { setRole(value as FinanceClientRole); setSearch(''); setCursors([]) },
        search, onSearchChange: value => { setSearch(value.slice(0, 200)); setCursors([]) },
        status: error ? <FinanceClientState state={error} recovery="source" retry={capabilities.refetch} /> : undefined,
        rows: current && !error ? page.data!.records.filter(client => client.role === role
          && client.reference.organizationId === source?.binding.organizationId
          && client.reference.teamId === source?.binding.teamId
          && client.reference.authorityBindingId === source?.binding.authorityBindingId
          && capability?.state === 'ready' && client.reference.nativeObjectId === capability.nativeObjectId
          && client.schemaVersion === capability.schemaVersion).map(client => ({
          id: client.reference.nativeRecordId, title: client.displayName ?? t('live.unnamedClient'),
          description: <>{client.contactFields.flatMap(field => Array.isArray(field.value) ? field.value : [field.value]).join(' · ')}
            <span className="block break-all">{t('live.nativeId')}: {client.reference.nativeRecordId}</span></>,
          onSelect: () => { if (capabilities.canUse() && page.canUse())
            setCandidate({ reference: client.reference, fence }) },
        })) : [],
        pagination: current && !error ? <PaginationFooter canNext={Boolean(page.data?.nextCursor)}
          canPrevious={cursors.length > 0} label="" page={cursors.length}
          pageCount={cursors.length + (page.data?.nextCursor ? 2 : 1)}
          pageSize={25} showPageSize={false} onPageSizeChange={() => undefined} onPageChange={next => {
            if (!page.canUse()) return
            if (next < cursors.length) setCursors(value => value.slice(0, -1))
            else if (page.data?.nextCursor) setCursors(value => [...value, page.data!.nextCursor!])
          }} /> : null,
      }} />}
      {beforeCover && source && createAdmission.canCreate() && capabilities.canUse() ? <button type="button"
        className="admin-button admin-button-secondary min-h-11" onClick={() => {
          if (!capabilities.canUse() || !createAdmission.canCreate()) return
          void beforeCover().then(() => {
            if (capabilities.canUse() && createAdmission.canCreate()) setCreating(source)
          }).catch(() => setStorageError(true))
        }}>{t('drafts.createClient')}</button> : null}
    </div>
  </Dialog>
}
const ResolveSelection = ({ reference, source, onSelect }: {
  reference: FinanceClientRef; source: Ready; onSelect: (client: FinanceClientRecord) => void
}) => {
  const fence = JSON.stringify([source.binding, source.roles, source.provenance])
  const resolved = useFinanceClientResolution(reference, fence)
  const sent = useRef(false)
  useEffect(() => {
    const data = resolved.data
    if (!data || !resolved.canUse() || sent.current) return
    if (!currentFinanceClient(reference, source, data)) return
    sent.current = true; onSelect(data.client)
  }, [onSelect, reference, resolved, source])
  const mismatch = source.binding.authorityBindingId !== reference.authorityBindingId
  return <FinanceClientState state={mismatch ? 'binding_changed' : resolved.isError
    ? financeFailureState(resolved.error) : resolved.data ? 'source_changed' : 'pending'} retry={resolved.refetch} />
}
