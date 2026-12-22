import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useTeamBanks } from '../../../components/features/finance/bank/BankConnections'
import { useBankPicker } from '../../../components/features/finance/bank/BankPicker'
import { formatNativeSummaryAmount } from '../../../facades/finance-native-summary/presentation'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import type { AccountFrame } from './AccountSection'
import { AdminContent } from './AdminContent'
import { textField } from './AdminFields'
import { useFinanceReadState } from './FinanceFields'

type Banks = ReturnType<typeof useTeamBanks>

export function FinanceBanks(frame: AccountFrame) {
  const banks = useTeamBanks()
  const { t, page, query, picker, canAdd, busy, notice, hasConnection, openPicker, provider,
    current, setConfirm, setNotice, setSelected } = banks
  const state = useFinanceReadState()
  const items = [...frame.items]
  if (!page || !query.canUse()) return <AdminContent {...frame} items={[...items, ...state(query)]} />
  if (!hasConnection) items.push({ id: 'empty', kind: 'empty', label: t('bankSettings.empty') })
  items.push({ id: 'intro', kind: 'notice', label: t('bankSettings.intro') })
  if (canAdd) items.push({ id: 'add', kind: 'button', primary: true, disabled: busy,
    label: t(hasConnection ? 'bankSettings.add' : 'bankSettings.first'), run: openPicker })
  if (notice && !picker && !current) items.push({ id: 'notice', kind: 'notice', label: t('bankSettings.' + notice) })
  for (const row of page.connections) items.push({ id: row.id, kind: 'row',
    label: row.institution ?? t('bankSettings.bank'), meta: t('bankSettings.status.' + row.status),
    detail: row.snapshot?.accounts.map(account => account.name + (account.mask ? ' ··' + account.mask : '')).join('\n'),
    run: () => { setNotice(''); setConfirm(false); setSelected(row.id) } })
  if (!provider && page.canLink) items.push({ id: 'missing', kind: 'notice', label: t('bankSettings.unavailable') })
  if (provider?.environment === 'sandbox') {
    items.push({ id: 'sandbox', kind: 'notice', label: t('bankSettings.sandbox'), tone: 'warning' })
  }
  if (picker && canAdd) return <Directory frame={{ ...frame, items }} banks={banks} />
  if (current) return <Bank key={current.id} frame={{ ...frame, items }} banks={banks} />
  return <AdminContent {...frame} items={items} />
}

function Directory({ frame, banks }: { frame: AccountFrame; banks: Banks }) {
  const { t, input, setInput, country, chooseCountry, countries, browsing, name, title, query,
    page, setPage, data } = useBankPicker()
  const state = useFinanceReadState()
  const { busy, setPicker, notice, selectBank } = banks
  const items = [textField('search-' + country, t('bankSettings.search'), input, setInput,
    { limit: 100, disabled: busy })]
  if (country) items.push({ id: 'countries', kind: 'button', label: t('bankSettings.countries'),
    run: () => chooseCountry(''), disabled: busy })
  if (notice) items.push({ id: 'notice', kind: 'notice', tone: 'danger', label: t('bankSettings.' + notice) })
  if (!data) items.push(...state(query))
  else {
    for (const code of countries) items.push({ id: 'region-' + code, kind: 'row', label: name(code),
      run: busy ? undefined : () => chooseCountry(code) })
    if (!browsing && data.countries.length) items.push({ id: 'all', kind: 'button', label: t('bankSettings.allBanks'),
      disabled: busy, run: () => chooseCountry('*') })
    for (const bank of data.banks) items.push({ id: 'bank-' + bank.id, kind: 'row', label: bank.name,
      detail: [bank.country && name(bank.country), bank.test && t('bankSettings.testBank')].filter(Boolean).join(' · '),
      run: busy ? undefined : () => { if (query.canUse() && banks.query.canUse()) selectBank(bank.id) } })
    if (!countries.length && !data.banks.length) items.push({ id: 'empty', kind: 'empty', label: t('common:noMatches') })
    if (page > 1 || data.hasMore) items.push({ id: 'pager', kind: 'pager', page, pageCount: page + Number(data.hasMore),
      previous: page > 1 && !busy ? () => setPage(page - 1) : undefined,
      next: data.hasMore && !busy ? () => setPage(page + 1) : undefined })
  }
  return <AdminContent {...frame} sheet={{ title, items, close: () => { if (!busy) setPicker(false) } }} />
}

function Bank({ frame, banks }: { frame: AccountFrame; banks: Banks }) {
  const { current, page, t, notice, busy, confirm, setConfirm, canManage, setSelected, run } = banks
  const { i18n } = useTranslation('finance')
  const [activity, toggle] = useState(false)
  if (!current || !page) return <AdminContent {...frame} />
  const { id, status, snapshot } = current
  const amount = (value: string, currency: string | null) =>
    [formatNativeSummaryAmount(value, i18n.language), currency].filter(Boolean).join(' ')
  const items: AdminItem[] = [{ id: 'status', kind: 'row', label: t('bankSettings.status.' + status),
    detail: current.refreshedAt ? t('bankSettings.asOf', {
      date: new Date(current.refreshedAt).toLocaleString(i18n.language),
    }) : undefined }]
  if (snapshot) {
    snapshot.accounts.forEach((account, index) => items.push({ id: 'account-' + index, kind: 'row',
      label: account.name + (account.mask ? ' ··' + account.mask : ''),
      detail: account.current !== null ? amount(account.current, account.currency) : undefined }))
    items.push({ id: 'activity', kind: 'button', label: t('bankSettings.activity'), run: () => toggle(!activity) })
    if (activity) {
      if (!snapshot.transactionsReady || !snapshot.transactions.length) items.push({ id: 'waiting', kind: 'notice',
        label: t(snapshot.transactionsReady ? 'bankSettings.noActivity' : 'bankSettings.preparing') })
      else snapshot.transactions.forEach((row, index) => items.push({ id: 'payment-' + index, kind: 'row',
        label: row.description, detail: [row.date, row.account, amount(row.amount, row.currency),
          row.pending && t('bankSettings.pendingPayment')].filter(Boolean).join(' · ') }))
    }
  }
  if (notice) items.push({ id: 'notice', kind: 'notice', label: t('bankSettings.' + notice) })
  if (status === 'pending' && current.own && canManage) items.push({ id: 'resume', kind: 'button',
    label: t('bankSettings.resume'), disabled: busy, run: () => void run(id, 'start') })
  if (['pending', 'expired', 'exchanging'].includes(status) && current.own && page.canLink) items.push({
    id: 'finish', kind: 'button', label: t('bankSettings.check'), disabled: busy, run: () => void run(id, 'finish') })
  if (status === 'connected' && canManage) items.push({ id: 'refresh', kind: 'button',
    label: t('bankSettings.refresh'), disabled: busy, run: () => void run(id, 'refresh') })
  if (page.canDisconnect && ['connected', 'disconnecting'].includes(status)) {
    if (confirm) items.push({ id: 'confirm', kind: 'notice', tone: 'warning', label: t('bankSettings.confirm') },
      { id: 'cancel', kind: 'button', label: t('cancel'), disabled: busy, run: () => setConfirm(false) })
    items.push({ id: 'disconnect', kind: 'button', label: t('bankSettings.disconnect'),
      disabled: busy, danger: true, run: () => confirm ? void run(id, 'disconnect') : setConfirm(true) })
  }
  return <AdminContent {...frame} sheet={{ title: current.institution ?? t('bankSettings.bank'), items,
    close: () => { if (!busy) setSelected('') } }} />
}
