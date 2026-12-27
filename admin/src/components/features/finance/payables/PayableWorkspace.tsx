import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { FINANCE_PAYABLE_PAGE_SIZE } from '@nessie/schemas/finance-payables'
import { cashPagePath } from '../../../../facades/finance-cash/presentation'
import { usePayablePage } from '../../../../facades/finance-payables/api'
import type { PayableEditor } from '../../../../facades/finance-payables/form'
import { payablePath, payableWorkspaceModel } from '../../../../facades/finance-payables/model'
import { useSearchParamPatch } from '../../../../hooks/useUrlParams'
import { LOCAL_BACK_PRIORITY, useLocalBack } from '../../../../navigation/LocalBackContext'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Section } from '../../../shared/PageBody'
import type { PageHeaderAction } from '../../../shared/ResponsivePageHeader'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { CashFacts } from '../cash/CashFacts'
import { FinanceDataTable } from '../FinanceDataTable'
import { FinanceInventoryScreen, FinancePagedFooter, parseFinancePage } from '../FinanceInventoryScreen'
import { FinanceReadState } from '../FinanceReadState'
import { PayableForm } from './PayableForm'
import { PayableProposalReview } from './PayableProposalReview'
import { FinanceBusinessLine } from '../entities/FinanceBusinessLine'

export function PayableWorkspace({ supplierId }: { supplierId: string }) {
  const [params] = useSearchParamPatch()
  const bill = params.get('bill')
  return <PayableRecord key={supplierId + (bill ?? '')} supplierId={supplierId} bill={bill} />
}

function PayableRecord({ supplierId, bill }: { supplierId: string; bill: string | null }) {
  const { t, i18n } = useTranslation('finance')
  const { t: common } = useTranslation('common')
  const [params, patchParams] = useSearchParamPatch()
  const open = useOpenRoute()
  const page = parseFinancePage(params.get('page'))
  const validBill = z.string().uuid().safeParse(bill)
  const billId = validBill.success ? validBill.data.toLowerCase() : undefined
  const proposal = z.string().uuid().safeParse(params.get('proposal'))
  const proposalId = proposal.success ? proposal.data.toLowerCase() : undefined
  const query = usePayablePage(supplierId, billId, page, !bill || validBill.success)
  const data = query.data
  const record = data?.selectedBill
  const model = data && payableWorkspaceModel(data, i18n.language, t)
  const [editor, setEditor] = useState<PayableEditor>()
  const [saved, setSaved] = useState(false)
  const canSubmit = () => query.canUse() && Boolean(data?.write) && Boolean(editor
    && (editor.action === 'bill' || editor.bill.revision === record?.revision))
  const stale = Boolean(editor && record && editor.action !== 'bill' && editor.bill.revision !== record.revision)
  const back = () => { void open(bill ? payablePath(supplierId) : cashPagePath('suppliers')) }
  useLocalBack({ id: 'finance-payable-editor', active: Boolean(editor), label: common('cancel'),
    priority: LOCAL_BACK_PRIORITY.columnBase, onBack: () => setEditor(undefined) })
  const actions: PageHeaderAction[] | undefined = editor ? undefined : model?.workspace.actions.map(action => ({
    ...action, priority: action.id === 'payment' ? 100 : action.id === 'voidBill' ? 10 : 50,
    primary: action.id === 'payment' || action.id === 'bill',
    tone: action.id === 'voidBill' ? 'danger' : undefined,
    onSelect: () => {
      if (!query.canUse()) return
      setSaved(false)
      if (action.id === 'bill') setEditor({ action: 'bill' })
      if (record && (action.id === 'payment' || action.id === 'credit' || action.id === 'voidBill'))
        setEditor({ action: action.id, bill: record })
    },
  }))
  const selectPage = (newPage: number) => patchParams({ page: newPage === 1 ? null : String(newPage) })

  return <FinanceInventoryScreen
    header={<ScreenHeader title={model?.workspace.title ?? t(bill ? 'payables.billDetails' : 'cash.supplier')}
      onBack={back} actions={actions} wrapTitle />}
    footer={!editor && data ? <FinancePagedFooter page={page} pageSize={FINANCE_PAYABLE_PAGE_SIZE}
      total={record?.adjustmentCount ?? data.count} onPageChange={selectPage} /> : undefined}
  >
    <FinanceBusinessLine />
    {bill && !validBill.success ? <p role="alert">{t('cash.recordMissing')}</p>
      : query.isError || !data ? <FinanceReadState
        error={query.isError ? query.error : undefined}
        retry={query.refetch} /> : null}
    {saved ? <p role="status">{t('cash.saved')}</p> : null}
    {model && !editor ? <>
      {model.facts.facts.length ? <CashFacts model={model.facts} /> : null}
      {data ? <PayableProposalReview supplierId={supplierId} billId={billId} proposalId={proposalId}
        write={data.write} onCompleted={query.refetch} /> : null}
      {model.source ? <button type="button" className="admin-button admin-button-secondary self-start"
        onClick={() => { if (query.canUse() && model.source) void open(model.source.path) }}>
        {model.source.label}
      </button> : null}
      <Section title={model.workspace.table.title}>
        <FinanceDataTable model={model.workspace.table} onOpen={record ? undefined : id => {
          if (query.canUse()) void open(payablePath(supplierId, id))
        }} renderCell={record ? (row, column) => {
          if (column !== 'payables.actions') return
          const item = model.adjustmentActions.find(candidate => candidate.id === row.id)
          if (!item) return
          return <div className="flex flex-wrap gap-2">
            {item.cashPath ? <button type="button" className="admin-button admin-button-secondary"
              aria-label={t('payables.openMovement') + ' ' + item.label}
              onClick={() => { if (query.canUse() && item.cashPath) void open(item.cashPath) }}>
              {t('payables.openMovement')}</button> : null}
            {item.reversal ? <button type="button" className="admin-button admin-button-secondary"
              aria-label={t(item.allocation ? 'payables.detachDebit' : 'payables.' + item.reversal) + ' ' + item.label}
              onClick={() => {
                if (!query.canUse() || !item.reversal) return
                setSaved(false)
                setEditor({ action: item.reversal, bill: record, adjustmentId: item.id, allocation: item.allocation })
              }}>{t(item.allocation ? 'payables.detachDebit' : 'payables.' + item.reversal)}</button> : null}
          </div>
        } : undefined} />
      </Section>
    </> : null}
    {editor ? <Section title={t('payables.' + editor.action)}>
      <PayableForm supplierId={supplierId} editor={editor} visible={Boolean(data)} canUse={canSubmit}
        stale={stale} onConflict={query.refetch} onCancel={() => setEditor(undefined)} onSaved={id => {
          setEditor(undefined)
          if (!query.canUse()) return
          if (!billId) { void open(payablePath(supplierId, id)); return }
          setSaved(true)
          selectPage(1)
          query.refetch()
        }} />
    </Section> : null}
  </FinanceInventoryScreen>
}
