import { ClientDraftDoorway } from '../drafts/ClientDraftDoorway'
import { useTranslation } from 'react-i18next'
import type { FinanceClientCapabilities, FinanceClientRef } from '@nessie/schemas'
import { useFinanceClientCapabilities, useFinanceClientResolution,
  financeFailureState, useFinanceClientAdmission } from '../../../../facades/finance-clients/hooks'
import { referenceFromCrm, financeClientPath, sameFinanceBinding, sameFinanceReference } from '../../../../facades/finance-clients/model'
import { crmRecordPath } from '../../../../facades/comms-crm/paths'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { FinanceClientState } from './FinanceClientState'

export type ClientFinanceSource = { provider: string; teamId: string; authorityId?: string; role?: 'business' | 'person';
  objectId: string; recordId: string }

/** One protected client context for Finance and business/person Clients sections. No financial facts are inferred. */
type ContextProps = { reference: FinanceClientRef } | { crm: ClientFinanceSource }
export const ClientFinanceContext = (props: ContextProps) => <div className="grid gap-4">
  <ClientDraftDoorway reference={'reference' in props ? props.reference : undefined} />
  <CurrentClientFinanceContext {...props} />
</div>
const CurrentClientFinanceContext = (props: ContextProps) => {
  const admission = useFinanceClientAdmission()
  const capabilities = useFinanceClientCapabilities()
  if (!capabilities.data) return <FinanceClientState state={capabilities.isError
    ? financeFailureState(capabilities.error) : 'pending'} retry={capabilities.refetch} />
  if (capabilities.data.state !== 'ready') return <FinanceClientState state={capabilities.data.state}
    retry={capabilities.refetch} />
  const source = capabilities.data
  if (source.binding.teamId !== admission.teamId || source.binding.organizationId !== admission.organizationId)
    return <FinanceClientState state="invalid_route" />
  if ('crm' in props) {
    const crm = props.crm
    if (crm.provider !== source.binding.provider || crm.teamId !== source.binding.teamId
      || crm.authorityId !== source.binding.authorityId)
      return <FinanceClientState state="source_changed" retry={capabilities.refetch} />
    const role = source.roles.find(item => item.role === crm.role)
    if (role && role.state !== 'ready') return <FinanceClientState state={role.state} retry={capabilities.refetch} />
  }
  const reference = 'reference' in props ? props.reference : referenceFromCrm(source.binding, source.roles, props.crm)
  if (!reference) return <FinanceClientState state="source_changed" retry={capabilities.refetch} />
  if (reference.authorityBindingId !== source.binding.authorityBindingId
    || reference.organizationId !== source.binding.organizationId || reference.teamId !== source.binding.teamId)
    return <FinanceClientState state="binding_changed" />
  const fence = JSON.stringify([source.binding, source.roles, source.provenance.authorityVersion,
    source.provenance.catalogSchemaVersion])
  return <ResolvedClientFinanceContext key={JSON.stringify([reference, fence])} reference={reference}
    source={source} fence={fence} inClients={'crm' in props} refreshSource={capabilities.refetch} />
}

const ResolvedClientFinanceContext = ({ reference, source, fence, inClients, refreshSource }: {
  reference: FinanceClientRef; source: Extract<FinanceClientCapabilities, { state: 'ready' }>;
  fence: string; inClients: boolean; refreshSource: () => unknown
}) => {
  const { t } = useTranslation('finance')
  const open = useOpenRoute()
  const query = useFinanceClientResolution(reference, fence)
  if (!query.data) return <FinanceClientState state={query.isError
    ? financeFailureState(query.error) : 'pending'} retry={refreshSource} />
  const { client, binding, provenance } = query.data
  const role = source.roles.find(role => role.state === 'ready' && role.nativeObjectId === reference.nativeObjectId)
  if (!sameFinanceBinding(binding, source.binding) || !sameFinanceReference(client.reference, reference)
    || provenance.authorityVersion !== source.provenance.authorityVersion
    || provenance.catalogSchemaVersion !== source.provenance.catalogSchemaVersion
    || !role || role.state !== 'ready' || role.schemaVersion !== client.schemaVersion)
    return <FinanceClientState state="source_changed" retry={refreshSource} />
  const path = crmRecordPath({ kind: 'objects', provider: reference.provider,
    teamId: reference.teamId, objectId: reference.nativeObjectId }, reference.nativeRecordId)
  return <section className="grid min-w-0 gap-4" data-client-finance-context data-nessie-private>
    <h2 className="break-words text-lg font-semibold">{client.displayName ?? t('live.unnamedClient')}</h2>
    {inClients ? <ClientDraftDoorway reference={reference} /> : null}
    <dl className="grid gap-2 break-words text-sm">
      {client.contactFields.map(field => <div key={field.key}>
        <dt className="text-[color:var(--tx3)]">{field.label}</dt>
        <dd>{Array.isArray(field.value) ? field.value.join(', ') : field.value}</dd>
      </div>)}
    </dl>
    <p role="status">{t('drafts.contextHint')}</p>
    <div className="flex flex-wrap gap-3">
      <button className="admin-button admin-button-secondary" type="button"
        onClick={() => { if (query.canUse()) void open(path) }}>{t('live.openClient')}</button>
      <button className="admin-button admin-button-secondary" type="button"
        onClick={() => { if (query.canUse()) void open(inClients ? financeClientPath(reference) : path + '?section=finance') }}>
        {t(inClients ? 'live.openFinance' : 'live.clientFinance')}</button>
    </div>
  </section>
}
