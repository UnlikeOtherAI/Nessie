import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FinanceNativeActionGateway, NativeActionKind } from '../../../../facades/finance-native-actions/contracts'
import { invoiceFieldGroups, creditFieldGroups } from '../../../../facades/finance-native-actions/fields'
import { useNativeAction } from '../../../../facades/finance-native-actions/useNativeAction'
import { useFinancePageAdmission } from '../../../../facades/finance-page-read'
import { Dialog } from '../../../shared/Dialog'
import { formatFinanceUtcDate } from '../FinanceProposalSection'
import { NativeFactsForm } from './NativeFactsForm'
import { NativeIssuerFacts, NativePartiesSummary, NativeReviewSummary } from './NativeReviewSummary'

export type NativeActionProps = { ledgerId: string; targetId: string; gateway?: FinanceNativeActionGateway
  beforeOpen?: () => Promise<void>; onRecorded?: (documentId: string) => void; onConfigureIssuer?: () => void }
const refusalRemedy = { later_rules: 'laterRulesRemedy', outside_rules: 'dateRemedy', credit_rules_ended: 'creditRulesEnded',
  credit_rules_differ: 'creditRulesDiffer', e_invoicing_required: 'eInvoicingRemedy' } as const
const button = 'admin-button admin-button-secondary admin-button-wrap min-h-11'

const NativeActionSession = ({ kind, ledgerId, targetId, gateway, beforeOpen, onRecorded, onConfigureIssuer }:
  NativeActionProps & { kind: NativeActionKind }) => {
  const { t, i18n } = useTranslation('financeNativeActions')
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState(0)
  const [openingFailed, setOpeningFailed] = useState(false)
  const action = useNativeAction(kind, ledgerId, targetId, gateway, open)
  const { draft, review, source, refusal } = action
  const context = source.data
  const attempt = draft.draft.attempt
  const receipt = attempt?.receipt
  const groupCount = (kind === 'invoice' ? invoiceFieldGroups : creditFieldGroups).length
  const reviewed = Boolean(review)
  const active = action.admission.enabled && !action.admission.covered
  useEffect(() => { if (!active) setOpen(false) }, [active])
  const cover = async () => {
    const buffer = draft.readDraft()
    if (buffer.attempt || buffer.history.length || buffer.lines.length || Object.keys(buffer.fields).length)
      await draft.flush({ requireLocal: true })
  }
  const close = () => { void cover().then(() => setOpen(false)).catch(() => setOpeningFailed(true)) }
  const trigger = async () => {
    try { await beforeOpen?.(); if (active) { setOpeningFailed(false); setOpen(true) } }
    catch { setOpeningFailed(true) }
  }
  const state = action.corrupt ? 'corrupt' : !gateway ? 'unavailable' : action.state
  const stateKey = { idle: '', invalid: 'invalid', unavailable: 'unavailable', reviewing: 'reviewing',
    reviewed: 'sourceReviewed', refused: 'refused', pending: 'pending', retry: 'retryReady',
    committed: receipt && attempt?.reviewed.preparationHash ? 'preparation.numbered' : 'committed', storage: 'storage', mismatch: 'mismatch', failed: 'failed', corrupt: 'corrupt' }[state]
  return <>
    <button type="button" className={button} disabled={!active} onClick={() => { void trigger() }}>
      {t(attempt ? 'resumeReview' : kind === 'invoice' ? 'reviewInvoice' : 'reviewCredit')}</button>
    {openingFailed ? <p role="alert">{t('storage')}</p> : null}
    <Dialog open={open && active} size="lg" title={t(kind === 'invoice' ? 'invoiceTitle' : 'creditTitle')}
      onClose={close} dismissDisabled={action.busy} footer={<div className="flex flex-wrap justify-end gap-2 border-t border-[color:var(--sep)] pt-4">
        <button type="button" className={button} disabled={action.busy} onClick={close}>{t('close')}</button>
        {!attempt && context && !action.corrupt ? <>
          {step > 0 ? <button type="button" className={button} disabled={action.busy}
            onClick={() => setStep(value => value - 1)}>{t('back')}</button> : null}
          {reviewed ? <><button type="button" className={button} disabled={action.busy}
            onClick={() => { action.update(current => ({ ...current })); setStep(0) }}>{t('editFacts')}</button>
            {action.canSubmit ? <button type="button" className="admin-button admin-button-primary min-h-11"
              disabled={action.busy} onClick={() => { void action.submit() }}>{t('preparation.prepare')}</button> : null}</>
            : step < groupCount - 1 ? <button type="button" className={button} disabled={action.busy}
              onClick={() => setStep(value => value + 1)}>{t('next')}</button>
              : <button type="button" className={button} disabled={action.busy || !source.canUse()}
                onClick={() => { void action.prepare() }}>{t('checkReview')}</button>}
        </> : null}
      </div>}>
      <div className="grid min-w-0 gap-6" data-nessie-private>
        {openingFailed ? <p role="alert">{t('storage')}</p> : null}
        {stateKey ? <p role={['invalid', 'storage', 'mismatch', 'failed', 'corrupt'].includes(state) ? 'alert' : 'status'}>
          {t(stateKey)}</p> : null}
        {refusal ? <p role="status">{t(refusalRemedy[refusal.reason], {
          from: formatFinanceUtcDate(refusal.effectiveFrom, i18n.language),
          through: formatFinanceUtcDate(refusal.effectiveThrough, i18n.language) })}</p> : null}
        {source.isLoading && gateway && !attempt ? <p role="status">{t('loading')}</p> : null}
        {source.isError && !attempt ? <div className="grid gap-3"><p role="alert">{t('sourceUnavailable')}</p>
          <button type="button" className={button} onClick={source.refetch}>{t('reload')}</button></div> : null}
        {attempt && !action.corrupt ? <>
          {receipt ? <>{state !== 'committed' || !attempt.reviewed.preparationHash
            ? <p>{t(attempt.reviewed.preparationHash ? 'preparation.numbered' : 'recordedAvailabilityUnknown')}</p> : null}
            {onRecorded ? <button type="button" className={button} onClick={() => onRecorded(receipt.resultId)}>
              {t(attempt.reviewed.preparationHash ? 'preparation.resume' : 'openDocument')}</button> : null}
            {kind === 'credit' ? <button type="button" className={button}
              disabled={action.busy || !source.canUse()}
              onClick={() => { void action.nextCredit(); setStep(0) }}>{t('newCreditReview')}</button> : null}</>
            : <><p>{t('pendingExplanation')}</p><div className="flex flex-wrap gap-2">
              <button type="button" className={button} disabled={action.busy}
                onClick={() => { void action.check() }}>{t('checkOutcome')}</button>
              {state === 'retry' && action.canRetry ? <button type="button" className={button} disabled={action.busy}
                onClick={() => { void action.retry() }}>{t('preparation.retry')}</button> : null}
            </div></>}
        </> : !action.corrupt && context ? <>
          {review ? <NativeReviewSummary context={context} review={review} buffer={draft.draft} /> : <>
            <NativePartiesSummary context={context} />
            {step === 0 ? <NativeIssuerFacts context={context} /> : null}
            <NativeFactsForm context={context} buffer={draft.draft} step={step} disabled={!source.canUse()}
              change={action.update} />
          </>}
          {reviewed ? <p>{t(action.canSubmit ? 'preparation.reviewed' : 'unavailable')}</p> : null}
          {onConfigureIssuer ? <button type="button" className={button} onClick={() => {
            void cover().then(() => { setOpen(false); onConfigureIssuer() })
              .catch(() => setOpeningFailed(true))
          }}>{t('reviewIssuer')}</button> : null}
        </> : null}
      </div>
    </Dialog>
  </>
}
export const NativeActionReview = (props: NativeActionProps & { kind: NativeActionKind }) => {
  const admission = useFinancePageAdmission()
  const key = JSON.stringify([admission.identity, props.kind, props.ledgerId, props.targetId])
  return <NativeActionSession key={key} {...props} />
}
