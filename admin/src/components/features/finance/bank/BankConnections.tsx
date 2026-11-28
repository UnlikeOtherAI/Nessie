import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { Landmark, Plus } from 'lucide-react'
import type { FinanceBankSnapshot } from '@nessie/schemas/finance-bank-connections'
import { useBankConnections } from '../../../../facades/finance-cash/bank-connections'
import { useFinancePageAdmission } from '../../../../facades/finance-page-read'
import { formatNativeSummaryAmount } from '../../../../facades/finance-native-summary/presentation'
import { GuideLink } from '../../../shared/GuideLink'
import { DataTable } from '../../../shared/DataTable'
import { Dialog } from '../../../shared/Dialog'
import { BankPicker } from './BankPicker'

const button = 'admin-button admin-button-secondary admin-button-wrap min-h-11'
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
function TeamBanks() {
  const { t } = useTranslation('finance')
  const { query, execute } = useBankConnections()
  const [params, setParams] = useSearchParams()
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const attemptedReturn = useRef('')
  const startKey = useRef(new Map<string, string>())
  const [picker, setPicker] = useState(false)
  const [selected, setSelected] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [notice, setNotice] = useState('')
  const page = query.data
  const returned = z.string().uuid().safeParse(params.get('bankReturn'))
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
    if (!page || !id || pending.current || attemptedReturn.current === id) return
    attemptedReturn.current = id
    // The callback is a navigation hint. Only the signed server reads the outcome from the provider.
    if (returnedRow && page.canLink && (['pending', 'expired', 'exchanging'].includes(returnedRow.status))) void run(id, 'finish')
    setParams(current => { const next = new URLSearchParams(current); next.delete('bankReturn'); return next }, { replace: true })
  })
  if (query.isError) return <div role="alert">{t('cash.unavailable')} <button type="button" className={button}
    onClick={query.refetch}>{t('cash.retry')}</button></div>
  if (!page || !query.canUse()) return <p role="status">{t('cash.loading')}</p>
  const provider = page.providers.find(p => p.id === 'finapi')
  const canAdd = Boolean(provider && page.canLink)
  const hasConnection = page.connections.some(r => r.status === 'connected' || r.status === 'disconnecting')
  const current = page.connections.find(r => r.id === selected)
  const canManage = Boolean(provider && current?.provider === 'finapi' && current.environment === provider.environment && page.canLink)
  const openPicker = () => { setNotice(''); setPicker(true) }
  const add = (first: boolean) => <button type="button" className="admin-button admin-button-primary min-h-11"
    disabled={busy} onClick={openPicker}><Plus size={16} aria-hidden="true" />{t(first ? 'bankSettings.first' : 'bankSettings.add')}</button>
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
    {picker && canAdd && <BankPicker busy={busy} error={notice === 'retry'} onClose={() => setPicker(false)} onSelect={bankId => {
      const key = startKey.current.get(bankId) ?? crypto.randomUUID()
      startKey.current.set(bankId, key)
      void run(key, 'start', bankId)
    }} />}
    {current && <Dialog open title={current.institution ?? t('bankSettings.bank')} onClose={() => setSelected('')} dismissDisabled={busy}>
      <div className="grid gap-3 p-4" data-nessie-private>
        <p>{t('bankSettings.status.' + current.status)}</p>
        {current.refreshedAt && <p>{t('bankSettings.asOf', { date: new Date(current.refreshedAt).toLocaleString() })}</p>}
        {current.snapshot && <BankActivity snapshot={current.snapshot} />}
        {notice && <p role={notice === 'retry' ? 'alert' : 'status'}>{t('bankSettings.' + notice)}</p>}
        <div className="flex flex-wrap gap-2">
          {current.status === 'pending' && current.own && canManage && <button type="button" className={button}
            disabled={busy} onClick={() => void run(current.id, 'start')}>{t('bankSettings.resume')}</button>}
          {['pending', 'expired', 'exchanging'].includes(current.status) && current.own && page.canLink &&
            <button type="button" className={button} disabled={busy} onClick={() => void run(current.id, 'finish')}>{t('bankSettings.check')}</button>}
          {current.status === 'connected' && canManage &&
            <button type="button" className={button} disabled={busy} onClick={() => void run(current.id, 'refresh')}>{t('bankSettings.refresh')}</button>}
          {page.canDisconnect && ['connected', 'disconnecting'].includes(current.status) && !confirm && <button type="button"
            disabled={busy} className={button} onClick={() => setConfirm(true)}>{t('bankSettings.disconnect')}</button>}
        </div>
        {confirm && page.canDisconnect && <div><p>{t('bankSettings.confirm')}</p>
          <button type="button" className={button} disabled={busy} onClick={() => void run(current.id, 'disconnect')}>{t('bankSettings.disconnect')}</button>
          <button type="button" className={button} disabled={busy} onClick={() => setConfirm(false)}>{t('cancel')}</button></div>}
      </div>
    </Dialog>}
  </div>
}
