import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { FINANCE_RECEIPT_HISTORY_PAGE_SIZE, type FinanceCashReceiptDetail } from '@nessie/schemas/finance-cash'
import { cashErrorKey } from '../../../../facades/finance-cash/api'
import { cashPagePath } from '../../../../facades/finance-cash/presentation'
import {
  cashReceiptActions, cashReceiptFacts, cashReceiptHistory, cashReceiptLinesAgree, cashReceiptOriginalPath,
  useCashReceipt, type ReceiptAction,
} from '../../../../facades/finance-cash/receipts'
import { useFinancePageAdmission } from '../../../../facades/finance-page-read'
import { payablePath } from '../../../../facades/finance-payables/model'
import { useFinanceBookPath } from '../../../../facades/finance-entities/book-scope'
import { downloadAuthedPath } from '../../../../lib/uploads'
import { LOCAL_BACK_PRIORITY, useLocalBack } from '../../../../navigation/LocalBackContext'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { Icon } from '../../../primitives/icons'
import { AttachmentFileButton } from '../../../shared/AttachmentFileButton'
import { useAttachmentViewer } from '../../../shared/AttachmentViewer'
import { PageFooter, Section } from '../../../shared/PageBody'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { FinanceInventoryScreen, parseFinancePage } from '../FinanceInventoryScreen'
import { FinanceKeyValueList, formatFinanceUtcDate } from '../FinanceProposalSection'
import { FinanceReadState } from '../FinanceReadState'
import { CashForm } from './CashForm'
import { CashReceiptCategory } from './CashReceiptCategory'
import { CashReceiptLines } from './CashReceiptLines'
import { CashReceiptDetach, CashReceiptMatching } from './CashReceiptMatching'
import { CashReceiptProposals } from './CashReceiptProposals'
import { FinanceBusinessLine } from '../entities/FinanceBusinessLine'

export function CashReceiptDetail({ id }: { id: string }) {
  const { t, i18n } = useTranslation('finance')
  const { t: tOperations } = useTranslation('operations')
  const { t: tCommon } = useTranslation('common')
  const session = useOptionalAuthSession()
  const bookPath = useFinanceBookPath()
  const { openAttachment, attachmentViewer } = useAttachmentViewer(session?.token ?? null)
  const { identity } = useFinancePageAdmission()
  const open = useOpenRoute()
  const [params, setParams] = useSearchParams()
  const parsedId = z.string().uuid().safeParse(id)
  const proposalId = z.string().uuid().safeParse(params.get('proposal')).data?.toLowerCase()
  const page = parseFinancePage(params.get('page'))
  const query = useCashReceipt(id.toLowerCase(), page, parsedId.success)
  const detail = query.data
  const [editor, setEditor] = useState<{ action: ReceiptAction; receipt: FinanceCashReceiptDetail }>()
  const [review, setReview] = useState(false)
  const [editingLines, setEditingLines] = useState(false)
  const [feedback, setFeedback] = useState('')
  useLocalBack({ id: 'cash-receipt-editor-' + id, active: Boolean(editor && detail), label: t('cash.receiptDetails'),
    priority: LOCAL_BACK_PRIORITY.columnBase, onBack: () => setEditor(undefined) })
  const actions = detail ? cashReceiptActions(detail) : []
  const facts = detail ? cashReceiptFacts(detail, i18n.language, t).slice(1) : []
  const history = detail ? cashReceiptHistory(detail, i18n.language, t,
    tOperations('audit.actor'), tCommon('unknownUser')) : []
  const count = Math.ceil((detail?.historyTotal ?? 0) / FINANCE_RECEIPT_HISTORY_PAGE_SIZE)
  const stale = Boolean(editor && detail
    && (editor.receipt.revision !== detail.revision || !actions.includes(editor.action)))
  const canMatch = detail?.link && !detail.payableBill && detail.status === 'unposted' && cashReceiptLinesAgree(detail)
  const reviewing = Boolean(review && canMatch)
  const movement = detail?.movement
  const matched = Boolean(movement?.matched)
  const displayDay = (day: string) => formatFinanceUtcDate(day, i18n.language)
  const openMovement = (entryId: string) => { if (query.canUse()) void open(cashPagePath('transactions') + '/' + entryId) }
  const headerActions = proposalId ? actions.filter(action => action === 'editReceipt') : actions
  const dataActions = !editor && !editingLines && detail ? headerActions.map((action, index) => ({
    id: action, label: t('cash.action.' + action), priority: 100 - index, primary: action === 'postReceipt',
    tone: action === 'voidReceipt' ? 'danger' as const : undefined,
    onSelect: () => { if (query.canUse()) { setFeedback(''); setEditor({ action, receipt: detail }) } },
  })) : undefined
  const canSubmit = () => query.canUse() && !stale && Boolean(editor && actions.includes(editor.action))
  const refresh = () => {
    setEditor(undefined); setReview(false); setFeedback('saved'); query.refetch()
    if (page > 1) setParams({}, { replace: true })
  }
  const download = () => {
    if (!detail || !query.canUse()) return
    setFeedback('')
    void downloadAuthedPath(bookPath(cashReceiptOriginalPath(detail.id)), detail.filename, session?.token ?? null)
      .catch(() => setFeedback('unavailable'))
  }
  return <FinanceInventoryScreen
    header={<ScreenHeader title={detail?.label ?? t('cash.receipt')} leading={<Icon name="fileText" size="lg" />}
      wrapTitle onBack={() => { void open(cashPagePath('receipts')) }} actions={reviewing ? [] : dataActions} />}
    footer={<>
      {attachmentViewer}
      {detail && !editor && !reviewing && (count > 1 || page > 1) ? <PageFooter><PaginationFooter
        page={page - 1} pageSize={FINANCE_RECEIPT_HISTORY_PAGE_SIZE}
        pageCount={count} label={t('cash.receiptHistory.title')} showPageSize={false} canPrevious={page > 1} canNext={page < count}
        onPageSizeChange={() => undefined} onPageChange={value => {
          if (query.canUse()) setParams({ page: String(value + 1) }, { replace: true })
        }} /></PageFooter> : null}
    </>}
  >
    <FinanceBusinessLine />
    {feedback ? <p role={feedback === 'unavailable' ? 'alert' : 'status'}>{t('cash.' + feedback)}</p> : null}
    {!parsedId.success ? <p role="alert">{t('cash.receiptMissing')}</p>
      : query.isError || !detail ? <FinanceReadState
        error={query.isError ? query.error : undefined}
        errorMessage={err => t('cash.' + (cashErrorKey(err) === 'conflict' ? 'receiptMissing' : cashErrorKey(err)))}
        retry={query.isError ? query.refetch : undefined}
      /> : null}
    {stale ? <div>
      <p role="alert">{t(editor?.action === 'voidReceipt' && matched ? 'cash.matchedReceipt' : 'cash.conflict')}</p>
      <button type="button" className="admin-button admin-button-secondary"
        onClick={() => setEditor(undefined)}>{t('cash.receiptDetails')}</button>
    </div> : null}
    {editor ? <CashForm action={editor.action} receipt={editor.receipt} preferredCurrency={null}
      suspended={!detail || stale} canUse={canSubmit} onConflict={query.refetch}
      onCancel={() => setEditor(undefined)} onSaved={refresh} /> : null}
    {detail && canMatch && !editor && !editingLines ? reviewing
      ? <CashReceiptMatching source="receipt" id={detail.id} canUse={query.canUse}
        onCancel={() => setReview(false)} onSaved={refresh} />
      : <button type="button" className="admin-button admin-button-secondary self-start"
        onClick={() => { if (query.canUse()) setReview(true) }}>{t('cash.receiptMatch.findExpense')}</button> : null}
    {detail && !editor && !reviewing ? <>
      {!editingLines ? <CashReceiptProposals key={identity + detail.id}
        receiptId={detail.id} revision={detail.revision}
        canPost={actions.includes('postReceipt')} canVoid={actions.includes('voidReceipt')}
        canUse={query.canUse} proposalId={proposalId} onPosted={query.refetch} /> : null}
      {detail.payableBill ? <button type="button" className="admin-button admin-button-secondary self-start"
        onClick={() => {
          const bill = detail.payableBill
          if (query.canUse() && bill) void open(payablePath(bill.supplierId, bill.id))
        }}>{t('payables.openBill')}</button> : null}
      <Section title={t('cash.receiptDetails')}>
        <FinanceKeyValueList variant="grid" className="grid gap-x-6 gap-y-3 sm:grid-cols-2"
          items={[{ label: t('cash.status'), value: t('cash.' + detail.status), bdi: true },
            ...facts.map(fact => ({ label: fact.label, value: fact.value, bdi: true }))]} />
      </Section>
    </> : null}
    {detail ? <Section title={t('cash.original')}>
      {detail.originalMime ? <AttachmentFileButton attachment={{
        id: detail.id, filename: detail.filename, mime: detail.originalMime,
        downloadPath: bookPath(cashReceiptOriginalPath(detail.id)), privateContent: true,
      }} onOpen={attachment => { if (query.canUse()) openAttachment(attachment) }} /> :
        <div className="grid justify-items-start gap-2">
          <p className="break-all"><bdi>{detail.filename}</bdi></p>
          <button type="button" className="admin-button admin-button-secondary" onClick={download}>{t('cash.download')}</button>
        </div>}
    </Section> : null}
    <CashReceiptCategory key={'category:' + identity + id} id={id} receipt={!editor && !reviewing && !editingLines ? detail : undefined}
      canUse={query.canUse} onSaved={refresh} />
    <CashReceiptLines key={identity + id} id={id} receipt={!editor && !reviewing ? detail : undefined}
      canUse={query.canUse} onSaved={refresh} onEditingChange={setEditingLines} />
    {detail && !editor && !reviewing ? <>
      {movement ? <Section title={t('cash.entry')}>
        <FinanceKeyValueList variant="grid" className="grid gap-x-6 gap-y-3 sm:grid-cols-2" items={[
          { label: t('cash.account'), value: movement.account, bdi: true },
          { label: t('cash.paidDate'), value: displayDay(movement.date), bdi: true },
          movement.reversal && { label: t('cash.correctionDate'), value: displayDay(movement.reversal.date), bdi: true },
        ]} />
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="admin-button admin-button-secondary"
            onClick={() => openMovement(movement.id)}>{t('cash.openExpense')}</button>
          {movement.reversal ? <button type="button" className="admin-button admin-button-secondary"
            onClick={() => openMovement(movement.reversal!.id)}>{t('cash.openCorrection')}</button> : null}
        </div>
        {movement.existing ? <p className="mt-3">{t(movement.locked ? 'cash.receiptMatch.locked' : 'cash.receiptMatch.linked')}</p> : null}
        {movement.existing && !movement.locked && detail.link ? <CashReceiptDetach receipt={detail}
          entryId={movement.id} canUse={query.canUse} onSaved={refresh} /> : null}
        {matched && detail.void && !movement.existing ? <div className="mt-3 grid justify-items-start gap-2">
          <p>{t('cash.matchedReceipt')}</p>
          <button type="button" className="admin-button admin-button-secondary"
            onClick={() => { void open(cashPagePath('reconciliation')) }}>{t('cash.reconciliation')}</button>
        </div> : null}
      </Section> : null}
      {detail.historyTotal ? <Section title={t('cash.receiptHistory.title')}>
        <ol className="grid gap-4">
          {history.map(event => <li key={event.id} className="grid gap-2">
            <h3 className="font-medium">{event.title}</h3>
            <FinanceKeyValueList variant="grid" className="grid gap-x-6 gap-y-3 sm:grid-cols-2"
              items={event.facts.map(fact => ({ label: fact.label, value: fact.value, bdi: true }))} />
          </li>)}
        </ol>
      </Section> : null}
    </> : null}
  </FinanceInventoryScreen>
}
