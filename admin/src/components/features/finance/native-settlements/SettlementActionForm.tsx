import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FinanceNativeAllocationSource } from '@nessie/schemas'
import { scopedContentStorageKey, readTeamContentContext, runInTeamContent, isCurrentTeamContent } from '../../../../lib/team-content-context'
import { readStored, writeStored } from '../../../../lib/draft-storage'
import { SettlementBufferSchema, emptySettlementBuffer, buildSettlementAttempt, buildSettlementRecord,
  type SettlementBuffer, type SettlementMode } from '../../../../facades/finance-native-settlements/buffer'
import type { SettlementContext, SettlementSourceRead } from '../../../../facades/finance-native-settlements/contracts'
import { SettlementAttemptSchema, type SettlementAttempt } from '../../../../facades/finance-native-settlements/attempts'
import type { useSettlementJournal } from '../../../../facades/finance-native-settlements/useSettlementJournal'
import { useSettlementBinding } from '../../../../facades/finance-native-settlements/provider'
import { FormField } from '../../../shared/FormField'
import { FinanceFieldControl } from '../FinanceFieldControl'
import { settlementFormPresentation, settlementReviewPresentation } from '../../../../facades/finance-native-settlements/presentation'
import { Dialog } from '../../../shared/Dialog'
import { Section } from '../../../shared/PageBody'
import { SettlementState } from './SettlementSections'

export const SettlementActionForm = ({ mode, context, current, source, invoiceId, allocationId,
  destinationLabel, journal, canUse }: {
  mode: SettlementMode; context: SettlementContext; current?: SettlementSourceRead;
  source?: FinanceNativeAllocationSource; invoiceId?: string; allocationId?: string; destinationLabel?: string;
  journal: ReturnType<typeof useSettlementJournal>; canUse: () => boolean
}) => {
  const { t } = useTranslation('financeNativeSettlements')
  const binding = useSettlementBinding()
  const storageKey = scopedContentStorageKey('finance-native-settlement-form:'
    + JSON.stringify([context.ledgerId, mode, source, allocationId]))
  const [buffer, setBuffer] = useState(emptySettlementBuffer)
  const editGeneration = useRef(0)
  const [reviewing, setReviewing] = useState(false)
  useEffect(() => () => { editGeneration.current++ }, [])
  const [ready, setReady] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [picker, setPicker] = useState<'debtor' | 'payer' | 'evidence' | null>(null)
  const [review, setReview] = useState<{ attempt: SettlementAttempt; words: SettlementBuffer } | null>(null)
  useEffect(() => {
    setReady(false); setReview(null)
    if (!storageKey) { setProblem('storage'); return }
    try {
      const raw = window.localStorage.getItem(storageKey)
      const parsed = raw === null ? emptySettlementBuffer() : SettlementBufferSchema.parse(readStored(storageKey))
      if ([parsed.debtor, parsed.payer].some(item => item && (item.reference.organizationId !== context.organizationId
        || item.reference.teamId !== context.teamId))) throw new Error('Party scope changed')
      setBuffer(parsed); setReady(true); setProblem(null)
    } catch { setProblem('storage') }
  }, [context.organizationId, context.teamId, storageKey])
  const edit = (change: Partial<SettlementBuffer>) => {
    editGeneration.current++; setReviewing(false)
    const next = { ...buffer, ...change }; setBuffer(next); setReview(null)
    if (!storageKey || !writeStored(storageKey, next)) { setProblem('storage'); setReady(false) }
    else { setProblem(null); setReady(true) }
  }
  const active = () => canUse() && context.effects === 'admitted' && context.actions.includes(mode)
  const currency = current?.capacity.available.currency
  const model = settlementFormPresentation(mode, buffer, { active: active(), ready,
    blocked: Boolean(journal.pending) || journal.busy || reviewing,
    clientPicker: Boolean(binding?.selectors.clientPicker),
    evidencePicker: Boolean(binding?.selectors.evidencePicker), currency, problem,
  }, t)
  const confirmation = review && active() ? settlementReviewPresentation(mode, review.words, currency,
    destinationLabel, journal.busy, t) : null
  const changeField = (id: string, value: string) => edit({ [id]: value })
  return <Section title={model.title}>
    <form className="grid min-w-0 gap-4" data-nessie-private onSubmit={event => {
      event.preventDefault()
      if (!active() || !ready || journal.pending || journal.busy || reviewing) return
      const generation = editGeneration.current, content = readTeamContentContext()
      const unchanged = () => generation === editGeneration.current && isCurrentTeamContent(content) && active()
      if ((mode === 'settlement.record' || mode === 'refund.record') && buffer.evidence?.evidence.attachmentId) {
        setProblem('retentionUnavailable'); return
      }
      setReviewing(true)
      void (async () => {
        let sourceReview = false
        try {
          const words = structuredClone(buffer)
          let attempt: SettlementAttempt
          if (mode === 'settlement.record') {
            const record = buildSettlementRecord(words, context)
            if (!binding) throw new Error('Reviewed settlement transport unavailable')
            sourceReview = true
            const reviewed = await runInTeamContent(content, () =>
              binding.adapter.reviewFinanceNativeSettlement(record))
            attempt = SettlementAttemptSchema.parse({ action: mode, command: { ...record, reviewed } })
          } else attempt = buildSettlementAttempt(mode, words, context, { current, source, invoiceId, allocationId })
          if (unchanged()) { setReview({ attempt, words }); setProblem(null) }
        } catch { if (unchanged()) setProblem(sourceReview ? 'reviewUnavailable' : 'invalid') }
        finally { if (unchanged()) setReviewing(false) }
      })()
    }}>
      {model.parties ? <>
        <FormField label={model.parties.debtor.label}><div className="flex flex-wrap items-center gap-3">
          <span>{model.parties.debtor.value}</span>
          <button type="button" className="admin-button admin-button-secondary min-h-11"
            disabled={model.parties.debtor.choose.disabled} onClick={() => setPicker('debtor')}>
            {model.parties.debtor.choose.label}</button>
        </div></FormField>
        <FormField label={model.parties.payer.label}><div className="flex flex-wrap items-center gap-3">
          <span>{model.parties.payer.value}</span>
          {model.parties.payer.choose ? <button type="button" className="admin-button admin-button-secondary min-h-11"
            disabled={model.parties.payer.choose.disabled} onClick={() => setPicker('payer')}>
            {model.parties.payer.choose.label}</button> : null}
          {model.parties.payer.unlink ? <button type="button" className="admin-button admin-button-secondary min-h-11"
            onClick={() => edit({ payer: null })}>{model.parties.payer.unlink.label}</button> : null}
        </div></FormField>
        <FinanceFieldControl field={model.parties.description} change={changeField} />
      </> : null}
      {model.amount ? <div className="grid min-w-0 max-w-sm grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] gap-4">
        <FinanceFieldControl field={model.amount.value} change={changeField} />
        {typeof model.amount.currency === 'object' ? <FinanceFieldControl field={model.amount.currency}
          change={changeField} />
          : <p className="self-end py-2">{model.amount.currency}</p>}
      </div> : null}
      <FinanceFieldControl field={model.date} change={changeField} />
      {model.reason ? <><FinanceFieldControl field={model.reason.field} change={changeField} />
        <p>{model.reason.notice}</p></> : null}
      {model.dispute ? <><FinanceFieldControl field={model.dispute.field} change={changeField} />
        <p>{model.dispute.notice}</p></> : null}
      {model.evidence ? <FormField label={model.evidence.label}>
        <div className="flex flex-wrap items-center gap-3"><span>{model.evidence.value}</span>
          <button type="button" className="admin-button admin-button-secondary min-h-11"
            disabled={model.evidence.choose.disabled} onClick={() => setPicker('evidence')}>
            {model.evidence.choose.label}</button>
        </div>
      </FormField> : null}
      {model.problem ? <SettlementState state={model.problem} /> : null}
      <button type="submit" className="admin-button admin-button-primary min-h-11 justify-self-start"
        disabled={model.review.disabled}>{model.review.label}</button>
    </form>
    {picker === 'evidence' ? binding?.selectors.evidencePicker?.({ onClose: () => setPicker(null),
      onSelect: selection => { if (active()) { edit({ evidence: selection }); setPicker(null) } } }) : null}
    {picker === 'debtor' || picker === 'payer' ? binding?.selectors.clientPicker?.({ role: picker, onClose: () => setPicker(null),
      onSelect: selection => {
        if (!active() || selection.reference.organizationId !== context.organizationId
          || selection.reference.teamId !== context.teamId) return
        edit({ [picker]: selection }); setPicker(null)
      } }) : null}
    {confirmation && review ? <Dialog open title={confirmation.title} onClose={() => setReview(null)}>
      <div className="grid min-w-0 gap-4 [overflow-wrap:anywhere]" data-nessie-private>
        <p>{confirmation.action}</p>
        {confirmation.facts.map(fact => <p key={fact.label}>{fact.label}: {fact.value}</p>)}
        <p>{confirmation.amount}</p>
        {confirmation.reason ? <p>{confirmation.reason}</p> : null}
        {confirmation.details.map(fact => <p key={fact.label}>{fact.label}: {fact.value}</p>)}
        <p>{confirmation.meaning}</p>
        <button type="button" className="admin-button admin-button-primary min-h-11" disabled={confirmation.confirm.disabled}
          onClick={() => { if (!active()) return
            void journal.submit(review.attempt).then(() => setReview(null)) }}>{confirmation.confirm.label}</button>
      </div>
    </Dialog> : null}
  </Section>
}
