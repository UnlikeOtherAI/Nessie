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
import { Input } from '../../../shared/FormControls'
import { Dialog } from '../../../shared/Dialog'
import { Section } from '../../../shared/PageBody'
import { SettlementState } from './SettlementState'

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
  const field = (name: 'amount' | 'currency' | 'date' | 'payerDescription' | 'reason' | 'disputedAmount',
    type: 'text' | 'date' = 'text') => <FormField label={t('fields.' + name)}>
    <Input value={buffer[name]} type={type} inputMode={name === 'amount' || name === 'disputedAmount' ? 'decimal' : undefined}
      maxLength={name === 'currency' ? 3 : name === 'amount' || name === 'disputedAmount' ? 100 : 500}
      onChange={event => edit({ [name]: event.target.value })} />
  </FormField>
  const title = t('actions.' + mode)
  return <Section title={title}>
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
      {mode === 'settlement.record' ? <>
        <FormField label={t('fields.debtor')}><div className="flex flex-wrap items-center gap-3">
          <span>{buffer.debtor?.label ?? t('missingDebtor')}</span>
          <button type="button" className="admin-button admin-button-secondary min-h-11"
            disabled={!binding?.selectors.clientPicker || !active()} onClick={() => setPicker('debtor')}>
            {t('chooseDebtor')}</button>
        </div></FormField>
        <FormField label={t('fields.payer')}><div className="flex flex-wrap items-center gap-3">
          <span>{buffer.payer?.label ?? t('unlinkedPayer')}</span>
          {binding?.selectors.clientPicker ? <button type="button" className="admin-button admin-button-secondary min-h-11"
            disabled={!active()} onClick={() => setPicker('payer')}>{t('choosePayer')}</button> : null}
          {buffer.payer ? <button type="button" className="admin-button admin-button-secondary min-h-11"
            onClick={() => edit({ payer: null })}>{t('unlinkPayer')}</button> : null}
        </div></FormField>
        {field('payerDescription')}
      </> : null}
      {mode !== 'allocation.reverse' ? <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        {field('amount')}{mode === 'settlement.record' ? field('currency')
          : <p className="self-end py-2">{current?.capacity.available.currency}</p>}
      </div> : null}
      {field('date', 'date')}
      {mode === 'allocation.reverse' ? <>{field('reason')}<p>{t('fullReversal')}</p></> : null}
      {mode === 'allocation.create' ? <>{field('disputedAmount')}<p>{t('unknownDispute')}</p></> : null}
      {mode === 'settlement.record' || mode === 'refund.record' ? <FormField label={t('fields.evidence')}>
        <div className="flex flex-wrap items-center gap-3"><span>{buffer.evidence?.label ?? t('missingEvidence')}</span>
          <button type="button" className="admin-button admin-button-secondary min-h-11"
            disabled={!binding?.selectors.evidencePicker || !active()} onClick={() => setPicker('evidence')}>
            {t('chooseEvidence')}</button>
        </div>
      </FormField> : null}
      {problem ? <SettlementState state={problem} /> : null}
      <button type="submit" className="admin-button admin-button-primary min-h-11 justify-self-start"
        disabled={!ready || !active() || Boolean(journal.pending) || journal.busy || reviewing}>{t('review')}</button>
    </form>
    {picker === 'evidence' ? binding?.selectors.evidencePicker?.({ onClose: () => setPicker(null),
      onSelect: selection => { if (active()) { edit({ evidence: selection }); setPicker(null) } } }) : null}
    {picker === 'debtor' || picker === 'payer' ? binding?.selectors.clientPicker?.({ role: picker, onClose: () => setPicker(null),
      onSelect: selection => {
        if (!active() || selection.reference.organizationId !== context.organizationId
          || selection.reference.teamId !== context.teamId) return
        edit({ [picker]: selection }); setPicker(null)
      } }) : null}
    {review && active() ? <Dialog open title={t('reviewTitle')} onClose={() => setReview(null)}>
      <div className="grid min-w-0 gap-4 [overflow-wrap:anywhere]" data-nessie-private>
        <p>{title}</p>
        {destinationLabel ? <p>{t('destination')}: {destinationLabel}</p> : null}
        {mode === 'settlement.record' ? <><p>{t('fields.debtor')}: {review.words.debtor?.label}</p>
          <p>{t('fields.payer')}: {review.words.payerDescription}</p></> : null}
        {mode !== 'allocation.reverse' ? <p>{review.words.amount} {mode === 'settlement.record'
          ? review.words.currency : current?.capacity.available.currency}</p> : <p>{t('fullReversal')}</p>}
        <p>{t('fields.date')}: {review.words.date}</p>
        {mode === 'allocation.reverse' ? <p>{review.words.reason}</p> : null}
        {mode === 'allocation.create' ? <p>{t('fields.disputedAmount')}: {review.words.disputedAmount === ''
          ? t('notKnown') : review.words.disputedAmount + ' ' + current?.capacity.available.currency}</p> : null}
        {review.words.evidence && (mode === 'settlement.record' || mode === 'refund.record')
          ? <p>{t('fields.evidence')}: {review.words.evidence.label} · {review.words.evidence.evidence.reference}</p> : null}
        <p>{t(mode === 'allocation.create' ? 'allocationMeaning' : mode === 'allocation.reverse'
          ? 'reversalMeaning' : mode === 'refund.record' ? 'refundMeaning' : 'recordMeaning')}</p>
        <button type="button" className="admin-button admin-button-primary min-h-11" disabled={journal.busy}
          onClick={() => { if (!active()) return
            void journal.submit(review.attempt).then(() => setReview(null)) }}>{t('confirm')}</button>
      </div>
    </Dialog> : null}
  </Section>
}
