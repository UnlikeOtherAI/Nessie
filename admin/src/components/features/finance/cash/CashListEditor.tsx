import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useParams } from 'react-router-dom'
import { z } from 'zod'
import { FinanceCashAreaSchema, type FinanceCashPage, type FinanceCashRow } from '@nessie/schemas/finance-cash'
import { useCashPage } from '../../../../facades/finance-cash/api'
import type { CashAction } from '../../../../facades/finance-cash/form'
import { cashAccountModel, cashPagePath, cashRecordPath, cashWorkspaceModel } from '../../../../facades/finance-cash/presentation'
import { scheduleActions } from '../../../../facades/finance-cash/schedule-presentation'
import { cashTemplateDetail } from '../../../../facades/finance-cash/template-presentation'
import { useLeaveGuard } from '../../../../providers/useLeaveGuard'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { PageBody } from '../../../shared/PageBody'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { Notice } from '../../../primitives/Notice'
import { BankFeedback } from '../bank/BankFeedback'
import { CashForm } from './CashForm'
import { ReceiptCamera } from './CashReceiptOriginal'
import { FinanceBusinessLine } from '../entities/FinanceBusinessLine'

function editorOptions(data: FinanceCashPage, record: string | undefined, locale: string, t: (key: string) => string) {
  if (!record) return cashWorkspaceModel(data, locale, t).actions
  if (data.selectedAccount) {
    const model = cashAccountModel(data.selectedAccount, data.write, locale, t)
    return [...cashWorkspaceModel(data, locale, t).actions, ...model.management]
  }
  const row = data.rows[0]
  if (row && data.area === 'schedules') return scheduleActions(row, data.write, t)
  if (row && data.area === 'templates') return cashTemplateDetail(row, data.write, locale, t)?.actions ?? []
  return []
}

type FormSeed = { selection?: FinanceCashRow; currency: string | null }

export function CashListEditor() {
  const { cashArea, cashRecordId, cashAction } = useParams()
  const { search } = useLocation()
  const { t, i18n } = useTranslation(['finance', 'agentPage'])
  const open = useOpenRoute()
  const area = FinanceCashAreaSchema.safeParse(cashArea).data
  const record = z.string().uuid().safeParse(cashRecordId).data?.toLowerCase()
  const supported = area && ['accounts', 'transactions', 'receipts', 'suppliers', 'schedules', 'templates'].includes(area)
  const valid = Boolean(supported && (!cashRecordId || record && ['accounts', 'schedules', 'templates'].includes(area!)))
  const list = area === 'accounts' && record ? 'transactions' : area
  const filters: Record<string, string> = record
    ? { [area === 'accounts' ? 'accountId' : area === 'schedules' ? 'scheduleId' : 'templateId']: record } : {}
  const query = useCashPage(list ?? 'transactions', 1, '', filters, valid)
  const data = query.data
  const option = data && editorOptions(data, record, i18n.language, t).find(item => item.id === cashAction)
  const [seed, setSeed] = useState<FormSeed>()
  if (!seed && option && data) setSeed({ currency: data.preferredCurrency,
    selection: record ? data.selectedAccount ?? data.rows[0] : undefined })
  const [dirty, setDirty] = useState(false)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const blocker = useLeaveGuard(dirty)
  const owner = !area ? '/finance' : record ? cashRecordPath(area, record) : cashPagePath(area)
  const close = () => { void open(owner + search, { replace: true }) }
  const saved = (id: string) => {
    if (!mounted.current) return
    setDirty(false)
    let path = owner + search
    if (cashAction === 'receipt') path = cashRecordPath('receipts', id)
    if (cashAction === 'account') path = cashRecordPath('accounts', id)
    if (cashAction === 'supplier') path = cashRecordPath('suppliers', id)
    if (cashAction === 'use' || cashAction === 'entry' || cashAction === 'transfer') path = cashRecordPath('transactions', id)
    if (cashAction === 'createTemplate') path = cashRecordPath('templates', id)
    if (cashAction === 'archiveTemplate') path = cashPagePath('templates')
    void open(path, { replace: true, state: { cashSaved: true } })
  }
  const useTemplate = cashAction === 'use'
  return <div className="flex h-full min-h-0 min-w-0 flex-col" data-nessie-private>
    <ScreenHeader title={option?.label ?? t('cash.ledger')} flowOwnsBack onBack={close} />
    <PageBody>
      <FinanceBusinessLine />
      {!valid || (data && !option) ? <Notice tone="warning" role="alert">{t('cash.denied')}</Notice>
        : !data ? <BankFeedback error={query.error} retry={query.refetch} /> : null}
      <ReceiptCamera key={cashAction === 'receipt' ? search : undefined}
        active={cashAction === 'receipt' && !query.isError && (!data || Boolean(option))}>
        {seed && cashAction && <CashForm action={useTemplate
          ? seed.selection?.template?.kind === 'transfer' ? 'transfer' : 'entry' : cashAction as CashAction}
          selection={useTemplate ? undefined : seed.selection} template={useTemplate ? seed.selection : undefined}
          pageTitle={option?.label} preferredCurrency={seed.currency} visible={Boolean(option)}
          canUse={() => Boolean(option) && query.canUse()}
          onDirty={() => setDirty(true)} onCancel={close} onSaved={saved} onConflict={query.refetch} />}
      </ReceiptCamera>
    </PageBody>
    <ConfirmDialog open={blocker.state === 'blocked' && dirty} destructive title={t('agentPage:save.leaveTitle')}
      cancelLabel={t('agentPage:save.stay')} confirmLabel={t('agentPage:save.discard')}
      onCancel={() => blocker.reset?.()} onConfirm={() => blocker.proceed?.()} />
  </div>
}
