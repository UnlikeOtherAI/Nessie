import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FinanceClientRecord, FinanceClientRef, FinanceDraftContent } from '@nessie/schemas'
import { financeFailureState, useFinanceClientCapabilities, useFinanceClientResolution } from '../../../../facades/finance-clients/hooks'
import { sameFinanceBinding, sameFinanceReference } from '../../../../facades/finance-clients/model'
import {
  draftAddressFields, draftCommercialFields, draftEvidencePresentation, draftTextField,
} from '../../../../facades/finance-drafts/editor-presentation'
import { draftFieldLabels, draftPartyLabels } from '../../../../facades/finance-drafts/labels'
import type { DraftBuffer } from '../../../../facades/finance-drafts/model'
import { useFinancePageAdmission } from '../../../../facades/finance-page-read'
import { Section } from '../../../shared/PageBody'
import { FinanceDraftEvidenceSelection } from '../evidence/FinanceDraftEvidenceSelection'
import { FinanceDraftLinkedEvidence } from '../evidence/FinanceDraftLinkedEvidence'
import { FinanceFieldControl } from '../FinanceFieldControl'
import { FinanceClientState } from '../live/FinanceClientState'
import { DraftLines } from './DraftLines'
import { FinanceDraftState } from './FinanceDraftState'

export type DraftFieldProps = {
  buffer: DraftBuffer; disabled: boolean
  change: (path: string, value: string) => void; errors?: Record<string, string>
  fieldId?: (path: string) => string; previousCopy?: boolean
}

export const DraftTextField = (props: DraftFieldProps & { path: string; label: string }) => {
  const { t } = useTranslation('finance')
  const field = draftTextField(props, props.path, props.label, t)
  return <FinanceFieldControl field={field} id={props.fieldId?.(field.id)} change={props.change} />
}

const DraftFieldGrid = ({ fields, change, fieldId }: Pick<DraftFieldProps, 'change' | 'fieldId'> & {
  fields: ReturnType<typeof draftAddressFields>
}) => <div className="grid min-w-0 max-w-3xl gap-4 sm:grid-cols-2">
  {fields.map(field => <FinanceFieldControl key={field.id} field={field} id={fieldId?.(field.id)} change={change}
    className={field.id.endsWith('.countryCode') || field.id.endsWith('.postalCode') ? '[&_.admin-input]:max-w-40' : undefined} />)}
</div>

export const DraftAddress = (props: DraftFieldProps & { owner: string }) => {
  const { t } = useTranslation('finance')
  return <DraftFieldGrid
    fields={draftAddressFields(props, props.owner, t)}
    change={props.change}
    fieldId={props.fieldId} />
}

export const DraftCommercial = (props: DraftFieldProps & { owner: string; title: string }) => {
  const { t } = useTranslation('finance')
  const model = draftCommercialFields(props, props.owner, t)
  return <Section title={props.title}>
    <DraftFieldGrid fields={model.fields} change={props.change} fieldId={props.fieldId} />
    <DraftFieldGrid fields={model.address} change={props.change} fieldId={props.fieldId} />
  </Section>
}

export const DraftInitialParty = ({ reference, onSelect }: {
  reference: FinanceClientRef; onSelect: (client: FinanceClientRecord) => void
}) => {
  const capabilities = useFinanceClientCapabilities()
  const source = capabilities.data?.state === 'ready' ? capabilities.data : null
  const resolution = useFinanceClientResolution(reference, JSON.stringify(source?.binding))
  const sent = useRef(false)
  useEffect(() => {
    const data = resolution.data
    if (sent.current || !source || !data || !resolution.canUse() || !capabilities.canUse()) return
    const role = source.roles.find(item => item.state === 'ready' && item.nativeObjectId === reference.nativeObjectId)
    if (role?.state !== 'ready' || role.role !== data.client.role || role.schemaVersion !== data.client.schemaVersion
      || data.provenance.authorityVersion !== source.provenance.authorityVersion
      || data.provenance.catalogSchemaVersion !== source.provenance.catalogSchemaVersion) return
    if (!sameFinanceBinding(source.binding, data.binding)
      || !sameFinanceReference(reference, data.client.reference)) return
    sent.current = true; onSelect(data.client)
  }, [capabilities, onSelect, reference, resolution, source])
  return <FinanceClientState state={resolution.isError ? financeFailureState(resolution.error)
    : capabilities.isError ? financeFailureState(capabilities.error) : 'pending'} retry={capabilities.refetch} />
}

export const DraftPreviousWords = ({ buffer }: { buffer: DraftBuffer }) => {
  const { t } = useTranslation('finance')
  const fields = { buffer, disabled: true, previousCopy: true, change: () => undefined }
  return <Section title={t('drafts.previousWords')} description={t('drafts.previousHint')}>
    <div className="grid gap-6">
      {(['billTo', 'payer'] as const).map(slot => buffer.base?.[slot] ? <DraftCommercial {...fields}
        key={slot} owner={slot + '.commercial'} title={t(draftPartyLabels[slot])} /> : null)}
      {buffer.base?.deliveryContact ? <Section title={t('drafts.deliveryContact')}>
        {(['name', 'email', 'phone'] as const).map(key => <DraftTextField {...fields} key={key}
          path={'deliveryContact.' + key} label={t(draftFieldLabels[key])} />)}
      </Section> : null}
      <DraftCommercial {...fields} owner="issuerIntent" title={t('drafts.issuer')} />
      <DraftAddress {...fields} owner="serviceLocation" />
      {(['currency', 'issueDate', 'dueDate', 'terms'] as const).map(key => <DraftTextField {...fields}
        key={key} path={key} label={t(draftFieldLabels[key])} />)}
      <DraftLines buffer={buffer} disabled change={() => undefined} />
    </div>
  </Section>
}

export const DraftEvidence = ({ draftId, files, savedIds, disabled, beforeCover, onChange }: {
  draftId: string; files: FinanceDraftContent['evidence']; savedIds: readonly string[]; disabled: boolean
  beforeCover: () => Promise<void>; onChange: (files: FinanceDraftContent['evidence']) => void
}) => {
  const { t } = useTranslation('finance')
  const actor = useFinancePageAdmission()
  const live = useRef({ mounted: true, disabled, identity: actor.identity })
  live.current.disabled = disabled; live.current.identity = actor.identity
  useEffect(() => { const state = live.current; state.mounted = true; return () => { state.mounted = false } }, [])
  const [picking, setPicking] = useState(false); const [storageFailed, setStorageFailed] = useState(false)
  const model = draftEvidencePresentation(files, savedIds, disabled, t)
  return <Section title={model.title} actions={model.choose ? <button type="button"
    className="admin-button admin-button-secondary min-h-11" onClick={() => {
      const identity = actor.identity
      const current = () => live.current.mounted && !live.current.disabled && live.current.identity === identity
      void beforeCover().then(() => { if (current()) { setStorageFailed(false); setPicking(true) } })
        .catch(() => { if (current()) setStorageFailed(true) })
    }}>{model.choose.label}</button> : undefined}>
    {storageFailed ? <FinanceDraftState state="storage" /> : null}
    {!model.files.length ? <p>{model.empty}</p> : model.files.map(file => <div className="grid gap-2" key={file.attachmentId}>
      {file.saved ? <FinanceDraftLinkedEvidence draftId={draftId} attachmentId={file.attachmentId} />
        : <FinanceDraftState state="local" />}
      {file.remove ? <button type="button" className="admin-button admin-button-secondary min-h-11 justify-self-start"
        onClick={() => onChange(files.filter(item => item.attachmentId !== file.attachmentId))}>
        {file.remove.label}</button> : null}
    </div>)}
    {picking && !disabled ? <FinanceDraftEvidenceSelection onClose={() => setPicking(false)} onSelect={attachmentId => {
      if (!files.some(file => file.attachmentId === attachmentId)) onChange([...files, { attachmentId, purpose: 'supporting' }])
      setPicking(false)
    }} /> : null}
  </Section>
}
