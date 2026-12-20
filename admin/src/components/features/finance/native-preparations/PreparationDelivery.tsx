import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { FinanceNativeIdSchema } from '@nessie/schemas'
import { FINANCE_NATIVE_RENDER_VERSION } from '@nessie/schemas/finance-invoice-appearance'
import { FinanceMailProposalSchema, FinanceMailSendSchema, type FinanceMailSelection,
  type FinanceMailSend } from '@nessie/schemas/finance-native-legal'
import { createFinanceMailGateway } from '../../../../facades/finance-native-delivery/api'
import { financeMailAction, reviewFinanceMail } from '../../../../facades/finance-native-delivery/model'
import { useFinancePageAdmission, useFinancePageRead } from '../../../../facades/finance-page-read'
import { readTeamContentContext, runInTeamContent } from '../../../../lib/team-content-context'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { Dialog } from '../../../shared/Dialog'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Section } from '../../../shared/PageBody'
import { useFinanceProposalReview } from '../../../../facades/finance-proposals'

type Props = {
  detail: { preparation: { target: Pick<FinanceMailSelection, 'documentId' | 'documentKind'> };
    preparedCommand: Pick<FinanceMailSelection, 'ledgerId'>; number: string }
  artifact: { artifactId: string; sha256: string; renderVersion?: string }
  canUse: () => boolean
  onRecorded: () => void
}

const button = 'admin-button admin-button-secondary admin-button-wrap min-h-11'
const field = 'block min-h-11 w-full min-w-0 rounded border border-[color:var(--sep)] bg-[color:var(--panel)] p-2'

function DeliveryDialog({ detail, artifact, canUse, onRecorded }: Props) {
  const { t, i18n } = useTranslation('financeNativeDelivery')
  const api = useApiClient()
  const openRoute = useOpenRoute()
  const [open, setOpen] = useState(false)
  const [senderId, setSenderId] = useState('')
  const [message, setMessage] = useState<string>()
  const [reviewed, setReviewed] = useState<FinanceMailSend>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const pending = useRef(false)
  const { documentId, documentKind } = detail.preparation.target
  const { ledgerId } = detail.preparedCommand
  const gateway = createFinanceMailGateway(api, { ledgerId, documentId, documentKind, artifactId: artifact.artifactId })
  const query = useFinancePageRead(['native-finance-mail', ledgerId, documentId, artifact.artifactId], gateway.read, open)
  const status = canUse() ? query.data : undefined
  const mailBody = message ?? t('defaultBody', { number: detail.number })
  const review = status ? reviewFinanceMail(status, artifact.sha256, senderId, mailBody) : null
  const action = financeMailAction(status, review)
  const exactReview = reviewed && review && JSON.stringify(reviewed) === JSON.stringify(review) ? reviewed : undefined
  const display = exactReview ?? status?.attempt
  const showMail = status && !status.blocked && (!status.attempt && !status.senders.length
    || status.attempt?.state === 'ready' && !status.attempt.canRetry)
  const request = async (mode: 'send' | 'record') => {
    if (!canUse() || !query.canUse() || pending.current || mode === 'send' && !exactReview) return
    const context = readTeamContentContext()
    pending.current = true
    setBusy(true)
    setFailed(false)
    try {
      const result = await runInTeamContent(context, () =>
        mode === 'send' ? gateway.send(FinanceMailSendSchema.parse(exactReview)) : gateway.record())
      if (!canUse() || !query.canUse()) return
      setReviewed(undefined)
      query.refetch()
      if (result.attempt?.state === 'recorded') onRecorded()
    } catch {
      if (canUse() && query.canUse()) {
        setFailed(true)
        setReviewed(undefined)
        query.refetch()
      }
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  const close = () => { setOpen(false); setReviewed(undefined); setFailed(false) }
  const refresh = () => {
    if (!canUse()) return
    setReviewed(undefined)
    setFailed(false)
    query.refetch()
  }
  return <>
    <button type="button" className={button + ' justify-self-start'} disabled={!canUse()}
      onClick={() => { if (canUse()) setOpen(true) }}>{t('open')}</button>
    <Dialog open={open && canUse()} title={t('title')} size="md" onClose={close} dismissDisabled={busy}
      footer={<div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={button} disabled={busy} onClick={close}>{t('close')}</button>
        {exactReview ? <>
          <button type="button" className={button} disabled={busy} onClick={() => setReviewed(undefined)}>{t('back')}</button>
          <button type="button" className="admin-button admin-button-primary min-h-11" disabled={busy || !query.canUse()}
            onClick={() => { void request('send') }}>{t(action === 'retry' ? 'retry' : 'send')}</button>
        </> : action === 'record' ? <button type="button" className={button} disabled={busy || !query.canUse()}
          onClick={() => { void request('record') }}>{t('record')}</button>
          : action === 'check' || query.isError ? <button type="button" className={button} disabled={busy} onClick={refresh}>
            {t('check')}</button>
            : review && (action === 'review' || action === 'retry') ? <button type="button" className={button}
              disabled={busy || !query.canUse()} onClick={() => setReviewed(review)}>{t('review')}</button> : null}
      </div>}>
      <div className="grid min-w-0 gap-4 [overflow-wrap:anywhere]" data-nessie-private>
        {failed || query.isError ? <p role="alert">{t('failed')}</p> : null}
        {busy || query.isLoading ? <p role="status">{t(busy && exactReview ? 'sendingEmail' : 'working')}</p> : null}
        {status?.attempt ? <p role="status">{t('state.' + status.attempt.state)}</p> : null}
        {status?.blocked && (!status.attempt || status.attempt.state === 'ready') ? <p>{t('blocked.' + status.blocked)}</p> : null}
        {showMail ? <div className="grid gap-2">
          <p>{t(status.attempt ? 'retryUnavailable' : 'noMailboxes')}</p>
          <button type="button" className={button + ' justify-self-start'} onClick={() => {
            if (canUse() && query.canUse()) { close(); void openRoute('/mail') }
          }}>{t('openMail')}</button>
        </div> : null}
        {display && status ? <EnvelopeFacts facts={[
            { label: t('from'), value: 'sender' in display ? display.sender : display.from },
            { label: t('to'), value: 'recipient' in display ? display.recipient : display.to },
            { label: t('subject'), value: display.subject },
            { label: t('attachment'), value: status.filename },
            { label: t('message'), value: display.body },
            ...('observedAt' in display && display.observedAt
              ? [{ label: t('acceptedAt'), value: new Intl.DateTimeFormat(i18n.resolvedLanguage, { dateStyle: 'medium', timeStyle: 'short' })
                .format(new Date(display.observedAt)) }] : []),
          ]} /> : null}
        {status && !status.attempt && !status.blocked && status.senders.length > 0 && !exactReview ? <>
          <label className="grid min-w-0 gap-1">
            {t('from')}
            <select className={field} value={senderId} disabled={busy}
              onChange={event => setSenderId(event.target.value)}>
              <option value="">{t('chooseMailbox')}</option>
              {status.senders.map(sender => <option key={sender.id} value={sender.id}>{sender.address}</option>)}
            </select>
          </label>
          <EnvelopeFacts facts={[
            { label: t('to'), value: status.recipient ?? '' },
            { label: t('subject'), value: status.number },
            { label: t('attachment'), value: status.filename },
          ]} />
          <label className="grid min-w-0 gap-1">
            {t('message')}
            <textarea className={field} rows={4} maxLength={4000} value={mailBody} disabled={busy}
              onChange={event => setMessage(event.target.value)} />
          </label>
        </> : null}
      </div>
    </Dialog>
  </>
}

function EnvelopeFacts({ facts }: { facts: { label: string; value: string }[] }) {
  return <dl className="grid min-w-0 gap-3">{facts.map(({ label, value }) =>
    <div key={label}><dt className="text-sm text-[color:var(--tx3)]">{label}</dt>
      <dd className="whitespace-pre-wrap break-words">{value}</dd></div>)}
  </dl>
}

export function PreparationDelivery(props: Props) {
  const { identity } = useFinancePageAdmission()
  const { documentId } = props.detail.preparation.target
  return <DeliveryDialog key={JSON.stringify([identity, documentId, props.artifact.artifactId])} {...props} />
}

export function PreparationMailProposals({ detail, artifacts, canUse, onRecorded, onDownload }: Omit<Props, 'artifact'> & {
  artifacts: Props['artifact'][]; onDownload: (artifactId: string) => void
}) {
  const { documentId, documentKind } = detail.preparation.target
  const { ledgerId } = detail.preparedCommand
  const { t, i18n } = useTranslation('financeNativeDelivery')
  const { t: approval } = useTranslation('channels')
  const { t: decision } = useTranslation('emailTriggerReplies')
  const [params] = useSearchParams()
  const id = FinanceNativeIdSchema.safeParse(params.get('mailProposal')).data?.toLowerCase()
  const statuses = {
    pending: approval('child.approvalGate.statusPending'), completed: t('state.accepted'),
    declined: approval('child.approvalGate.statusRejected'), cancelled: approval('child.approvalGate.statusCancelled'),
    expired: approval('child.approvalGate.statusExpired'), dispatching: t('state.sending'),
    delivery_unknown: t('state.unknown'),
  }
  const proposals = useFinanceProposalReview({ key: ['native-mail-proposals', ledgerId, documentId],
    listPath: `/api/v1/finance/native/preparations/${documentId}/email/proposals?documentKind=${documentKind}`,
    proposalId: id, schema: FinanceMailProposalSchema, matches: ({ review }) => review.selection.ledgerId === ledgerId
      && review.selection.documentId === documentId && review.selection.documentKind === documentKind,
    onCompleted: onRecorded,
  })
  if (!proposals.target && !proposals.data?.length) return null
  const format = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
  return <Section title={t('title')}>
    {proposals.failure || proposals.isError ? <p role="alert">{t('failed')}</p> : null}
    {proposals.target && proposals.isLoading ? <p role="status">{t('working')}</p> : null}
    {proposals.data?.map(row => {
      const { message } = row.review
      const exact = artifacts.find(artifact => artifact.artifactId === row.review.selection.artifactId
        && artifact.sha256 === message.pdfSha256)
      const currentExact = Boolean(exact && exact.renderVersion === FINANCE_NATIVE_RENDER_VERSION)
      return <div key={row.id} className="grid gap-3" data-nessie-private>
        <p role="status">{statuses[row.status]}</p>
        <EnvelopeFacts facts={[
          { label: t('from'), value: message.sender }, { label: t('to'), value: message.recipient },
          { label: t('subject'), value: message.subject }, { label: t('message'), value: message.body },
          ...(row.receipt ? [{ label: t('acceptedAt'), value: format.format(new Date(row.receipt.observedAt)) }] : []),
        ]} />
        {exact ? <button type="button" className={button + ' justify-self-start'} disabled={!proposals.canUse()}
          onClick={() => onDownload(exact.artifactId)}>{t('attachment')}</button> : null}
        {row.status === 'pending' ? <div className="flex gap-2 flex-wrap">
          <button type="button" className="admin-button admin-button-primary min-h-11"
            disabled={proposals.saving || !canUse() || !proposals.canUse() || !currentExact}
            onClick={() => { void proposals.decide(row, 'approved') }}>{t('send')}</button>
          <button type="button" className={button} disabled={proposals.saving || !proposals.canUse()}
            onClick={() => { void proposals.decide(row, 'declined') }}>{decision('decline')}</button>
        </div> : row.status === 'dispatching' || row.status === 'delivery_unknown' ?
          <button type="button" className={button} onClick={proposals.refetch}>{t('check')}</button> : null}
      </div>
    })}
  </Section>
}
