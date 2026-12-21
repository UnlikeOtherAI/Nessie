import { ConnectedFinanceNativeProvider } from '../native-summary/ConnectedFinanceNativeProvider'
import { FinanceNativeSummary } from '../native-summary/FinanceNativeSummary'
import { FinanceNativeTeamDoorway } from '../native-summary/FinanceNativeTeamDoorway'
import { ClientDraftDoorway } from '../drafts/ClientDraftDoorway'
import { useFinanceDraftCapabilities } from '../../../../facades/finance-drafts/reads'
import { useTranslation } from 'react-i18next'
import type { FinanceClientCapabilities, FinanceClientRef } from '@nessie/schemas'
import { useFinanceClientCapabilities, useFinanceClientResolution,
  financeFailureState, useFinanceClientAdmission } from '../../../../facades/finance-clients/hooks'
import { referenceFromCrm, financeClientPath, currentFinanceClient } from '../../../../facades/finance-clients/model'
import { crmRecordPath } from '../../../../facades/comms-crm/paths'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { FinanceClientState } from './FinanceClientState'

export type ClientFinanceSource = { provider: string; teamId: string; authorityId?: string; role?: 'business' | 'person';
  objectId: string; recordId: string }

/** One protected client context for Finance and business/person Clients sections. No financial facts are inferred. */
type ContextProps = { reference: FinanceClientRef } | { crm: ClientFinanceSource }
const ClientFinanceContextContent = (props: ContextProps) => {
  const admission = useFinanceClientAdmission()
  const capabilities = useFinanceClientCapabilities()
  // Draft permission belongs to this mounted team view. Resolving the CRM
  // record only changes where its button leads, never the permission request.
  const drafts = useFinanceDraftCapabilities()
  const savedReference = 'reference' in props ? props.reference : undefined
  const failure = (state: Parameters<typeof FinanceClientState>[0]['state'], retiredLink = false) =>
    <div className="grid min-w-0 gap-4 [overflow-wrap:anywhere]" data-nessie-private>
      <FinanceClientState state={state} recovery={retiredLink ? 'link' : 'source'} retry={capabilities.refetch} />
      <ClientDraftDoorway capabilities={drafts} reference={savedReference} />
      {savedReference ? <FinanceNativeSummary reference={savedReference} /> : <FinanceNativeTeamDoorway />}
    </div>
  if (!capabilities.data) return failure(capabilities.isError ? financeFailureState(capabilities.error) : 'pending')
  if (capabilities.data.state !== 'ready') return failure(capabilities.data.state)
  const source = capabilities.data
  if (source.binding.teamId !== admission.teamId || source.binding.organizationId !== admission.organizationId)
    return failure('invalid_route')
  if ('crm' in props) {
    const crm = props.crm
    if (crm.provider !== source.binding.provider || crm.teamId !== source.binding.teamId
      || crm.authorityId !== source.binding.authorityId)
      return failure('source_changed')
    const role = source.roles.find(item => item.role === crm.role)
    if (role && role.state !== 'ready') return failure(role.state)
  }
  const reference = 'reference' in props ? props.reference : referenceFromCrm(source.binding, source.roles, props.crm)
  if (!reference) return failure('source_changed')
  if (reference.authorityBindingId !== source.binding.authorityBindingId
    || reference.organizationId !== source.binding.organizationId || reference.teamId !== source.binding.teamId)
    return failure('binding_changed', true)
  const fence = JSON.stringify([source.binding, source.roles, source.provenance.authorityVersion,
    source.provenance.catalogSchemaVersion])
  return <ResolvedClientFinanceContext key={JSON.stringify([reference, fence])} reference={reference}
    drafts={drafts} source={source} fence={fence} inClients={'crm' in props} refreshSource={capabilities.refetch} />
}

const ResolvedClientFinanceContext = ({
  reference, source, fence, inClients, refreshSource, drafts,
}: {
  drafts: ReturnType<typeof useFinanceDraftCapabilities>
  reference: FinanceClientRef; source: Extract<FinanceClientCapabilities, { state: 'ready' }>;
  fence: string; inClients: boolean; refreshSource: () => unknown
}) => {
  const { t } = useTranslation('finance')
  const open = useOpenRoute()
  const query = useFinanceClientResolution(reference, fence)
  const state = !query.data ? query.isError ? financeFailureState(query.error) : 'pending'
    : !currentFinanceClient(reference, source, query.data) ? 'source_changed' : null
  const client = !state && query.data ? query.data.client : null
  const path = crmRecordPath({ kind: 'objects', provider: reference.provider,
    teamId: reference.teamId, objectId: reference.nativeObjectId }, reference.nativeRecordId)
  // The reference and source fence already key this component. Keep the
  // independently authorised summary mounted across the pending to ready change.
  return <section className="grid min-w-0 max-w-full gap-4 [overflow-wrap:anywhere]"
    data-client-finance-context={client ? true : undefined} data-nessie-private>
    {client
      ? <h2 className="min-w-0 text-lg font-semibold">{client.displayName ?? t('live.unnamedClient')}</h2>
      : <FinanceClientState state={state ?? 'pending'} retry={refreshSource} />}
    <ClientDraftDoorway capabilities={drafts} reference={reference} />
    {client && !inClients && <dl className="grid min-w-0 gap-2 text-sm">
      {client.contactFields.map(field => <div className="min-w-0" key={field.key}>
        <dt className="text-[color:var(--tx3)]">{field.label}</dt>
        <dd>{Array.isArray(field.value) ? field.value.join(', ') : field.value}</dd>
      </div>)}
    </dl>}
    <FinanceNativeSummary reference={reference} />
    {client && <button className="admin-button admin-button-secondary admin-button-wrap min-h-11 justify-self-start" type="button"
      onClick={() => { if (query.canUse()) void open(inClients ? financeClientPath(reference) : path) }}>
      {t(inClients ? 'live.openFinance' : 'live.openClient')}</button>}
  </section>
}

export const ClientFinanceContext = (props: ContextProps) => <ConnectedFinanceNativeProvider>
  <ClientFinanceContextContent {...props} />
</ConnectedFinanceNativeProvider>
