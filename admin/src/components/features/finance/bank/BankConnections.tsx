import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { Landmark, Plus } from 'lucide-react'
import type { FinanceBankSnapshot } from '@nessie/schemas/finance-bank-connections'
import { useBankConnections } from '../../../../facades/finance-cash/bank-connections'
import { useFinancePageAdmission } from '../../../../facades/finance-page-read'
import { formatNativeSummaryAmount } from '../../../../facades/finance-native-summary/presentation'
import { useConsumedIntent } from '../../../../navigation/intent'
import { Button } from '../../../primitives/Button'
import { GuideLink } from '../../../shared/GuideLink'
import { DataTable } from '../../../shared/DataTable'
import { Dialog } from '../../../shared/Dialog'
import { FinanceReadState } from '../FinanceReadState'
import { BankPicker } from './BankPicker'
function BankActivity({ snapshot }: { snapshot: FinanceBankSnapshot }) {
  const { t, i18n } = useTranslation('finance')
  const amount = (value: string, currency: string | null) => [formatNativeSummaryAmount(value, i18n.language), currency].filter(Boolean).join(' ')
  return <>
    <ul className="grid gap-2">{snapshot.accounts.map((account, index) => <li key={index}>
      {account.name}{account.mask && ' ··' + account.mask}{account.current !== null && ' · ' + amount(account.current, account.currency)}
    </li>)}</ul>
    <details><summary className="min-h-11 cursor-pointer">{t('bankSettings.activity')}</summary>
      {!snapshot.transactionsReady ? <p>{t('bankSettings.preparing')}</p> : snapshot.transactions.length
        ? <ul className="grid gap-2">{snapshot.transactions.map((row, index) => <li key={index}>
          <span>{row.date} · {row.account} · {row.description}</span>{' '}
          <strong>{amount(row.amount, row.currency)}</strong>{row.pending && ' · ' + t('bankSettings.pendingPayment')}
        </li>)}</ul> : <p>{t('bankSettings.noActivity')}</p>}
    </details>
  </>
}

export function BankConnections() {
  const { identity } = useFinancePageAdmission()
  return <TeamBanks key={identity} />
}
export function useTeamBanks() {
  const { t } = useTranslation('finance')
  const { query, execute } = useBankConnections()
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const attemptedReturn = useRef(0)
  const startKey = useRef(new Map<string, string>())
  const [picker, setPicker] = useState(false)
  const [selected, setSelected] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [notice, setNotice] = useState('')
  const page = query.data
  const callback = useConsumedIntent('bankReturn', { enabled: Boolean(page) && !busy && query.canUse() })
  const returned = z.string().uuid().safeParse(callback.value)
  const id = returned.success ? returned.data : ''
  const run = async (target: string, action: 'start' | 'finish' | 'refresh' | 'disconnect', bankId?: string) => {
    if (pending.current || !query.canUse()) return
    pending.current = true
    setBusy(true)
    setNotice('')
    try {
      const outcome = await execute(target, action, bankId)
      if (action === 'start') {
        if (bankId) startKey.current.delete(bankId)
        setPicker(false)
      }
      else if (action === 'finish' && outcome === 'pending') setNotice('waiting')
      if (action === 'finish' && outcome === 'connected') await execute(target, 'refresh')
      if (action === 'disconnect') { setConfirm(false); setSelected('') }
    } catch { setNotice('retry') }
    finally {
      pending.current = false
      setBusy(false)
      if (query.canUse()) query.refetch()
    }
  }
  const returnedRow = page?.connections.find(row => row.id === id && row.own)
  useEffect(() => {
    if (!page || !id || pending.current || attemptedReturn.current === callback.serial) return
    attemptedReturn.current = callback.serial
    // The callback is a navigation hint. Only the signed server reads the outcome from the provider.
    if (returnedRow && page.canLink && (['pending', 'expired', 'exchanging'].includes(returnedRow.status))) void run(id, 'finish')
  })
  const provider = page?.providers.find(p => p.id === 'finapi')
  const canAdd = Boolean(provider && page?.canLink)
  const hasConnection = page?.connections.some(r => r.status === 'connected' || r.status === 'disconnecting')
  const current = page?.connections.find(r => r.id === selected)
  const canManage = Boolean(provider && current?.provider === 'finapi' && current.environment === provider.environment && page?.canLink)
  const openPicker = () => { setNotice(''); setPicker(true) }
  const selectBank = (bankId: string) => {
    const key = startKey.current.get(bankId) ?? crypto.randomUUID()
    startKey.current.set(bankId, key)
    void run(key, 'start', bankId)
  }
  return { t, query, run, busy, notice, setNotice, picker, setPicker, setSelected, confirm, setConfirm,
    page, provider, canAdd, hasConnection, current, canManage, openPicker, selectBank }
}

function TeamBanks() {
  const { t, query, run, busy, notice, setNotice, picker, setPicker, setSelected, confirm, setConfirm,
    page, provider, canAdd, hasConnection, current, canManage, openPicker, selectBank } = useTeamBanks()
  if (query.isError) return <FinanceReadState message={t('cash.unavailable')} minHeight retry={query.refetch} role="alert" />
  if (!page || !query.canUse()) return <FinanceReadState />
  const add = (first: boolean) => <Button className="min-h-11" disabled={busy} onClick={openPicker} variant="primary">
    <Plus size={16} aria-hidden="true" />{t(first ? 'bankSettings.first' : 'bankSettings.add')}
  </Button>
  return <div className="grid min-w-0 gap-4" data-nessie-private>
    {hasConnection ? <div className="flex flex-wrap items-center justify-between gap-3">
      <p>{t('bankSettings.intro')}</p>{canAdd && add(false)}</div> :
      <div className="flex min-h-56 flex-col items-center justify-center gap-3 rounded-xl border border-[var(--line)] p-6 text-center">
        <Landmark aria-hidden="true" size={28} /><p>{t('bankSettings.empty')}</p>
        {canAdd && add(true)}<p className="text-sm text-[var(--tx2)]">{t('bankSettings.intro')}</p>
      </div>}
    {notice && !picker && !current && <p role={notice === 'retry' ? 'alert' : 'status'}>{t('bankSettings.' + notice)}</p>}
    {page.connections.length > 0 && <DataTable label={t('bankSettings.tabs.banks')} rows={page.connections} rowKey={r => r.id}
      stackBelowSm expandable={false} onRowClick={r => { setNotice(''); setConfirm(false); setSelected(r.id) }}
      rowActionLabel={r => r.institution ?? t('bankSettings.bank')}
      columns={[
        { key: 'bank', header: t('bankSettings.bank'), render: r => <strong>{r.institution ?? t('bankSettings.bank')}</strong> },
        { key: 'accounts', header: t('bankSettings.accounts'), render: r => r.snapshot?.accounts.length
          ? <ul>{r.snapshot.accounts.map((a, i) => <li key={i}>{a.name}{a.mask && ' ··' + a.mask}</li>)}</ul> : '—' },
        { key: 'status', header: t('bankSettings.state'), render: r => t('bankSettings.status.' + r.status) },
      ]} />}
    {!provider && page.canLink && <p role="status">{t('bankSettings.unavailable')}</p>}
    {provider?.environment === 'sandbox' && <p className="text-sm text-[var(--tx2)]">{t('bankSettings.sandbox')}</p>}
    <GuideLink href="https://nessie.works/docs/clients#finance-bank-reconciliation" />
    {picker && canAdd && <BankPicker busy={busy} error={notice === 'retry'} onClose={() => setPicker(false)} onSelect={selectBank} />}
    {current && <Dialog open title={current.institution ?? t('bankSettings.bank')} onClose={() => setSelected('')} dismissDisabled={busy}>
      <div className="grid gap-3 p-4" data-nessie-private>
        <p>{t('bankSettings.status.' + current.status)}</p>
        {current.refreshedAt && <p>{t('bankSettings.asOf', { date: new Date(current.refreshedAt).toLocaleString() })}</p>}
        {current.snapshot && <BankActivity snapshot={current.snapshot} />}
        {notice && <p role={notice === 'retry' ? 'alert' : 'status'}>{t('bankSettings.' + notice)}</p>}
        <div className="flex flex-wrap gap-2">
          {current.status === 'pending' && current.own && canManage && <Button className="min-h-11" wrap
            disabled={busy} onClick={() => void run(current.id, 'start')}>{t('bankSettings.resume')}</Button>}
          {['pending', 'expired', 'exchanging'].includes(current.status) && current.own && page.canLink &&
            <Button className="min-h-11" wrap disabled={busy} onClick={() => void run(current.id, 'finish')}>{t('bankSettings.check')}</Button>}
          {current.status === 'connected' && canManage &&
            <Button className="min-h-11" wrap disabled={busy} onClick={() => void run(current.id, 'refresh')}>{t('bankSettings.refresh')}</Button>}
          {page.canDisconnect && ['connected', 'disconnecting'].includes(current.status) && !confirm && <Button className="min-h-11" wrap
            disabled={busy} onClick={() => setConfirm(true)}>{t('bankSettings.disconnect')}</Button>}
        </div>
        {confirm && page.canDisconnect && <div><p>{t('bankSettings.confirm')}</p>
          <Button className="min-h-11" wrap disabled={busy} onClick={() => void run(current.id, 'disconnect')}>{t('bankSettings.disconnect')}</Button>
          <Button className="min-h-11" wrap disabled={busy} onClick={() => setConfirm(false)}>{t('cancel')}</Button></div>}
      </div>
    </Dialog>}
  </div>
}
