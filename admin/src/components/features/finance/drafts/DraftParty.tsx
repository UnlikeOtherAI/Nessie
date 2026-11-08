import { draftFieldLabels, draftPartyLabels, draftPartyHintLabels, draftReadOnlyPartyHintLabels } from './labels'
import { useTranslation } from 'react-i18next'
import type { FinanceDraftContent } from '@nessie/schemas'
import { useFinanceClientResolution, financeFailureState } from '../../../../facades/finance-clients/hooks'
import { sameFinanceReference } from '../../../../facades/finance-clients/model'
import { crmRecordPath } from '../../../../facades/comms-crm/paths'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Section } from '../../../shared/PageBody'
import { FinanceClientState } from '../live/FinanceClientState'
import { DraftCommercial, DraftTextField, type DraftFieldProps } from './DraftFields'

type Slot = 'billTo' | 'payer' | 'deliveryContact'
const chooserLabel = { billTo: 'drafts.chooseBillTo', payer: 'drafts.choosePayer',
  deliveryContact: 'drafts.chooseDeliveryContact' } as const
export const DraftParty = (props: DraftFieldProps & { slot: Slot; choose: () => void; remove?: () => void;
  copy: (path: string, value: unknown) => void }) => {
  const { t } = useTranslation('finance')
  const party = props.buffer.base?.[props.slot]
  return <Section title={t(draftPartyLabels[props.slot])} description={props.disabled
      ? t(draftReadOnlyPartyHintLabels[props.slot]) : t(draftPartyHintLabels[props.slot])}
    actions={!props.disabled ? <div className="flex flex-wrap gap-2"><button type="button"
      className="admin-button admin-button-secondary admin-button-wrap min-h-11" onClick={props.choose}>{t(chooserLabel[props.slot])}</button>
      {party && props.remove ? <button type="button" className="admin-button admin-button-secondary admin-button-wrap min-h-11"
        onClick={props.remove}>{t('drafts.clearParty')}</button> : null}</div> : undefined}>
    {party ? <>
      <CurrentParty party={party} slot={props.slot} disabled={props.disabled} copy={props.copy} />
      {props.slot === 'deliveryContact' ? <div className="grid gap-4 sm:grid-cols-2">
        {(['name', 'email', 'phone'] as const).map(key => <DraftTextField {...props} key={key}
          path={'deliveryContact.' + key} label={t(draftFieldLabels[key])} />)}
      </div> : <DraftCommercial {...props} owner={props.slot + '.commercial'} title={t('drafts.acceptedFields')} />}
    </> : <p>{t('drafts.noParty')}</p>}
  </Section>
}
const CurrentParty = ({ party, slot, disabled, copy }: {
  party: NonNullable<FinanceDraftContent[Slot]>; slot: Slot; disabled: boolean;
  copy: (path: string, value: unknown) => void
}) => {
  const { t } = useTranslation('finance'); const open = useOpenRoute()
  const query = useFinanceClientResolution(party.reference, JSON.stringify(party.reference))
  const resolved = query.data
  if (!resolved) return <div className="grid min-w-0 gap-3">
    <FinanceClientState state={query.isError ? financeFailureState(query.error) : 'pending'} retry={query.refetch} />
    {query.isError ? <p>{t('drafts.retainedHint')}</p> : null}
  </div>
  if (!sameFinanceReference(resolved.client.reference, party.reference)
    || resolved.client.role !== party.role
    || resolved.binding.organizationId !== party.reference.organizationId
    || resolved.binding.teamId !== party.reference.teamId
    || resolved.binding.provider !== party.reference.provider
    || resolved.binding.authorityBindingId !== party.reference.authorityBindingId)
    return <FinanceClientState state="source_changed" />
  const { client, provenance } = resolved
  const accept = (path: string, fieldKey: string, value: string) => {
    if (!disabled && query.canUse()) copy(path, { value, source: { kind: 'crm', reference: client.reference,
      fieldKey, authorityVersion: provenance.authorityVersion, schemaVersion: client.schemaVersion,
      recordVersion: client.recordVersion, observedAt: provenance.observedAt } })
  }
  return <div className="grid min-w-0 gap-3 [overflow-wrap:anywhere]" data-nessie-private>
    <p className="break-words">{t('drafts.currentClient')}: {client.displayName ?? t('live.unnamedClient')}</p>
    <div className="flex flex-wrap gap-2"><button className="admin-button admin-button-secondary admin-button-wrap min-h-11" type="button"
      onClick={() => { if (query.canUse()) void open(crmRecordPath({ kind: 'objects', provider: party.reference.provider,
        teamId: party.reference.teamId, objectId: party.reference.nativeObjectId }, party.reference.nativeRecordId)) }}>
      {t('live.openClient')}</button>
      {!disabled && client.displayName ? <button className="admin-button admin-button-secondary admin-button-wrap min-h-11" type="button"
        onClick={() => accept(slot === 'deliveryContact' ? 'deliveryContact.name' : slot + '.commercial.legalName',
          'displayName', client.displayName!)}>{t('drafts.copyName')}</button> : null}
      {slot === 'deliveryContact' && !disabled ? client.contactFields.flatMap(field =>
        (Array.isArray(field.value) ? field.value : [field.value]).map((value, i) => <button
          className="admin-button admin-button-secondary admin-button-wrap min-h-11 break-all" type="button" key={field.key + ':' + i}
          onClick={() => accept('deliveryContact.' + field.type, field.key, value)}>
          {t('drafts.copyContact', { value })}</button>)) : null}
    </div>
  </div>
}
