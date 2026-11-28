import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { FinanceBankProviderSchema, type FinanceBankProviderId, type FinanceBankSnapshot } from '@nessie/schemas/finance-bank-connections'
import { useBankConnections } from '../../../../facades/finance-cash/bank-connections'
import { useFinancePageAdmission } from '../../../../facades/finance-page-read'
import { formatNativeSummaryAmount } from '../../../../facades/finance-native-summary/presentation'
import { GuideLink } from '../../../shared/GuideLink'
import { Section } from '../../../shared/PageBody'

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
  const startKey = useRef<Partial<Record<FinanceBankProviderId, string>>>({})
  const [confirm, setConfirm] = useState('')
  const [notice, setNotice] = useState('')
  const page = query.data
  const returned = z.string().uuid().safeParse(params.get('bankReturn'))
  const id = returned.success ? returned.data : ''
  const run = async (target: string, action: 'start' | 'finish' | 'refresh' | 'disconnect', provider?: FinanceBankProviderId) => {
    if (pending.current || !query.canUse()) return
    pending.current = true
    setBusy(true)
    setNotice('')
    try {
      const outcome = await execute(target, action, provider)
      if (action === 'start' && provider) delete startKey.current[provider]
      else if (action === 'finish' && outcome === 'pending') setNotice('waiting')
      if (action === 'finish' && outcome === 'connected') await execute(target, 'refresh')
      if (action === 'disconnect') setConfirm('')
    } catch { setNotice('retry') }
    finally { pending.current = false; setBusy(false); query.refetch() }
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
  return <div className="grid min-w-0 gap-4" data-nessie-private>
    <p>{t('bankSettings.intro')}</p>
    <div className="grid gap-4 sm:grid-cols-2">{FinanceBankProviderSchema.options.map(provider => {
      const enabled = page.providers.find(p => p.id === provider)
      return <section key={provider} className="grid content-start justify-items-start gap-2">
        <h3 className="font-medium">{t('bankSettings.provider.' + provider)}</h3>
        <p>{t('bankSettings.detail.' + provider)}</p>
        {enabled?.environment === 'sandbox' && <p>{t('bankSettings.sandbox')}</p>}
        {!enabled && <p>{t('bankSettings.unavailable')}</p>}
        {enabled && page.canLink && <button type="button" className="admin-button admin-button-primary min-h-11"
          disabled={busy} onClick={() => {
            const key = startKey.current[provider] ??= crypto.randomUUID()
            void run(key, 'start', provider)
          }}>{t('bankSettings.start.' + provider)}</button>}
      </section>
    })}</div>
    <GuideLink href="https://nessie.works/docs/clients#finance-bank-reconciliation" />
    {notice && <p role={notice === 'retry' ? 'alert' : 'status'}>{t('bankSettings.' + notice)}</p>}
    {page.connections.map(row => {
      const available = page.providers.some(p => p.id === row.provider && p.environment === row.environment)
      return <Section key={row.id} title={row.institution ?? t('bankSettings.bank')}>
      <p>{t('bankSettings.provider.' + row.provider)} · {t('bankSettings.status.' + row.status)}{row.environment === 'sandbox' && ' · ' + t('bankSettings.sandbox')}</p>
      {row.refreshedAt && <p>{t('bankSettings.asOf', { date: new Date(row.refreshedAt).toLocaleString() })}</p>}
      {row.snapshot && <BankActivity snapshot={row.snapshot} />}
      <div className="flex flex-wrap gap-2">
        {row.status === 'pending' && row.own && page.canLink && available && <>
          <button type="button" className={button} disabled={busy} onClick={() => { void run(row.id, 'start', row.provider) }}>{t('bankSettings.resume')}</button>
          <button type="button" className={button} disabled={busy} onClick={() => { void run(row.id, 'finish') }}>{t('bankSettings.check')}</button></>}
        {(row.status === 'expired' || row.status === 'exchanging') && row.own && page.canLink && available &&
          <button type="button" className={button} disabled={busy} onClick={() => { void run(row.id, 'finish') }}>{t('bankSettings.check')}</button>}
        {row.status === 'connected' && page.canLink && available &&
          <button type="button" className={button} disabled={busy} onClick={() => { void run(row.id, 'refresh') }}>{t('bankSettings.refresh')}</button>}
        {page.canDisconnect && (row.status === 'connected' || row.status === 'disconnecting') && confirm !== row.id && <button type="button" disabled={busy} className={button}
          onClick={() => setConfirm(row.id)}>{t('bankSettings.disconnect')}</button>}
      </div>
      {confirm === row.id && <div><p>{t('bankSettings.confirm')}</p>
        <button type="button" className={button} disabled={busy} onClick={() => { void run(row.id, 'disconnect') }}>{t('bankSettings.disconnect')}</button>
        <button type="button" className={button} onClick={() => setConfirm('')}>{t('cancel')}</button></div>}
    </Section>})}
  </div>
}
