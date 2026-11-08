import { financeMoney, financeRecordRow, mapFinanceScreen, appendFinanceContent,
  type FinanceSession } from './finance-records'
import { replaceFinanceRecords } from './finance-collections'
import { financeAccount, financeAccounts, financeMovements, accountBalanceMinor, ledgerAmount } from './ledger-model'
import { ledgerAccountRoute, selectedLedgerAccount, accountScheduleUses, archiveReplacement } from './ledger-accounts'
import { settingsAccountOptions, settingsAccountLabel } from './configuration-references'
import { selectedStatement, accountUnreconciledCount } from './ledger-reconciliation'
import type { MockNode, MockScreen } from './mock-types'

const accountRow = (session: FinanceSession, accountId: string): MockNode => {
  const account = financeAccount(session, accountId)!
  const row = financeRecordRow(`ledger-account-${account.id}`, account.name,
    `${account.type} · ${account.currency}${account.parentId ? ' · Business accounts' : ''}`
      + (accountUnreconciledCount(session, account.id) ? ` · ${accountUnreconciledCount(session, account.id)} not reconciled` : ''),
    financeMoney(ledgerAmount(accountBalanceMinor(session, account.id), account.currency), account.currency),
    account.id === 'old-cash' && account.archived ? 'account_restore'
      : account.id.startsWith('ledger-child_account_new') ? 'child_account' : ledgerAccountRoute(account.id))
  return { ...row, interaction: [{ type: 'set_state', stateKey: 'finance_account', value: account.id }, ...row.interaction ?? []] }
}
export const projectLedgerAccounts = (source: MockScreen, id: string, session: FinanceSession): MockScreen => {
  let screen = source
  if (['accounts', 'accounts_archived', 'business_accounts'].includes(id)) {
    const accounts = financeAccounts(session).filter(item => id === 'accounts_archived' ? item.archived
      : !item.archived && (id !== 'business_accounts' || item.parentId === 'business'))
    const rows = accounts.map(item => accountRow(session, item.id))
    if (id === 'accounts') rows.unshift(financeRecordRow('ledger-business-accounts', 'Business accounts',
      'Parent · child balances grouped by currency', 'Open', 'business_accounts'))
    screen = replaceFinanceRecords(screen, rows, true)
  }
  const ownId = id === 'account_card' ? 'card' : id === 'account_eur' ? 'eur' : id === 'account_reserve' ? 'reserve'
    : id.startsWith('child') ? session.records.ledger.childAccountId : selectedLedgerAccount(session).id
  const account = financeAccount(session, ownId ?? 'main') ?? selectedLedgerAccount(session)
  const balance = financeMoney(ledgerAmount(accountBalanceMinor(session, account.id), account.currency),
    account.currency)
  const statement = selectedStatement(session, account.id)
  const unreconciled = accountUnreconciledCount(session, account.id)
  const headingId = screen.content[0]?.children?.find(node => node.component === 'heading')?.id
  const archiveText = (id: string, key: string, textValues: Record<string, string>): MockNode => ({
    id, component: 'paragraph', props: { textKey: `accountPresentation.${key}`, textValues },
  })
  const archiveReadback = (id: string): MockNode => ({ id, component: 'stack', props: { gap: 12 }, children: [
    archiveText(`${id}-retained`, 'archiveRetained', { account: account.name, balance }),
    ...(account.archiveScheduleIds ?? []).flatMap(key => {
      const row = session.records.settings.schedules[key]
      return row ? [archiveText(`${id}-${key}`, 'archiveScheduleCurrent', {
        schedule: row.name, account: settingsAccountLabel(session, row.accountId) })] : []
    }),
  ] })
  screen = mapFinanceScreen(screen, node => {
    const schedules = accountScheduleUses(session, account.id)
    const requiresReplacement = schedules.length > 0
    const replacement = archiveReplacement(session)
    if (node.id === 'paragraph_2305') return { ...node, props: { ...node.props,
      textKey: 'accountPresentation.replacementHelp', textValues: {
        schedules: accountScheduleUses(session, account.id).map(row => row.name).join(', '),
        account: account.name, currency: account.currency } } }
    if (node.id === 'paragraph_2307') return { ...node, props: { ...node.props,
      textKey: 'accountPresentation.replacementHistory' } }
    if (node.id === 'select_2306') return { ...node, props: { ...node.props,
      value: replacement?.id ?? '', options: settingsAccountOptions(session).filter(item =>
        item.value !== account.id && financeAccount(session, item.value)?.currency === account.currency) } }
    if (id === 'account_archive' && !requiresReplacement && ['alert_808', 'button_809'].includes(node.id)) return null
    if (id === 'account_archive' && !requiresReplacement && node.id === 'button_2304') return { ...node,
      props: { ...node.props, label: 'Review archive' },
      interaction: [{ type: 'navigation', targetRoute: 'account_archive_confirm' }] }
    if (node.id === 'paragraph_2309') return { id: node.id, component: 'stack', props: { gap: 12 }, children: [
      archiveText('archive-account-review', 'archiveReview', { account: account.name, balance }),
      ...requiresReplacement ? [archiveText('archive-schedule-review', 'archiveScheduleReview', {
        schedules: schedules.map(row => row.name).join(', '), replacement: settingsAccountLabel(session, replacement?.id ?? '') })] : [],
    ] }
    if (['paragraph_2314', 'paragraph_4058'].includes(node.id)) return archiveReadback(node.id)
    if (node.id === 'paragraph_4049') return archiveText(node.id, 'restoreHelp', { currency: account.currency })
    if (['button_4048', 'button_4050'].includes(node.id)) return { ...node,
      props: { ...node.props, label: `Restore ${account.name}` } }
    if (id === 'business_accounts' && node.id === 'paragraph_3708') return null
    if (id === 'business_accounts' && node.id === 'paragraph_3346') return { ...node,
      props: { ...node.props, text: undefined, textKey: 'accountPresentation.parentBalances' } }
    if (id === 'account_edit' && node.id === 'paragraph_802') return { ...node,
      props: { ...node.props, text: undefined, textKey: 'accountPresentation.currencyFixed',
        textValues: { currency: account.currency } } }
    if (id === 'account' && node.component === 'badge') return { ...node, props: { ...node.props,
      text: `${account.type} · ${account.currency}${account.archived ? ' · Archived' : ''}` } }
    if (['account', 'account_card', 'account_eur', 'account_reserve', 'child_account'].includes(id) && node.id === headingId) {
      return { ...node, props: { ...node.props, text: account.name } }
    }
    if (id === 'child_transactions' && node.id === headingId) return { ...node,
      props: { ...node.props, text: `${account.name} · transactions` } }
    if (['account_edit', 'account_history', 'account_archive', 'account_archive_replace', 'account_archive_confirm',
      'account_archived_done', 'main_account_restore'].includes(id) && typeof node.props?.text === 'string') {
      return { ...node, props: { ...node.props, text: node.props.text.replaceAll('Main account', account.name) } }
    }
    if (['stat_737', 'stat_771', 'stat_783', 'stat_2816'].includes(node.id)
      || id === 'child_account' && node.component === 'stat') return { ...node, stateBindings: {},
      props: { ...node.props, value: balance } }
    if (node.id === 'stat_738') return { ...node, props: { ...node.props, value: String(unreconciled) } }
    if (node.id === 'stat_784') return { ...node, props: { ...node.props,
      value: financeMoney(financeAccount(session, 'card')!.creditLimit ?? '0.00') } }
    if (id === 'account_history' && node.id === 'table_2599') {
      const movements = financeMovements(session).filter(item => item.accountId === account.id)
        .sort((a, b) => b.date.localeCompare(a.date))
      return { ...node, props: { ...node.props, rows: [...movements.map(item => ({
        c0: `${item.date} · ${item.payee} · ${item.amount} ${item.currency}`,
        c1: financeMoney(ledgerAmount(accountBalanceMinor(session, account.id, item.date), account.currency),
          account.currency),
      })), { c0: `${account.date} · Opening balance`, c1: financeMoney(account.opening, account.currency) }] } }
    }
    if (id === 'account_history' && node.component === 'chart') return null
    const route = node.interaction?.find(action => action.type === 'navigation')?.targetRoute?.replace(/^m_/, '')
    if (['account_card', 'account_eur'].includes(id) && route === `reconcile_${account.id}` && statement.status === 'complete') {
      return { ...node, interaction: [{ type: 'navigation', targetRoute: `statement_${account.id}` }] }
    }
    if (id === 'account' && account.archived && ['button_766', 'button_767', 'button_768'].includes(node.id)) return null
    if (id === 'account' && account.archived && node.id === 'stack_4061') return { ...node, visibility: undefined }
    if (id === 'account' && !account.archived && node.id === 'stack_4061') return null
    if (id === 'account' && account.archived && node.id === 'button_4060') return { ...node,
      props: { ...node.props, label: `Restore ${account.name}` } }
    if (id === 'child_account' && node.id === 'paragraph_3383') return {
      id: node.id, component: 'table', presentation: { kind: 'facts', label: 'c0', value: 'c1', numericRows: [2] },
      props: { columns: [{ key: 'c0', label: '' }, { key: 'c1', label: '' }], rows: [
        { labelKey: 'accountPresentation.parentAccount', c1: 'Business accounts' },
        { labelKey: 'accountPresentation.currency', c1: account.currency },
        { labelKey: 'accountPresentation.recordedBalance', c1: balance },
      ] },
    }
    if (['child_account', 'child_transactions'].includes(id) && node.component === 'paragraph') {
      if (['paragraph_3377', 'paragraph_12418'].includes(node.id)) return { ...node, stateBindings: {},
        props: { ...node.props, text: `${account.name} · ${balance}` } }
      return null
    }
    if (id === 'balance_adjust' && node.id === 'paragraph_822') return { ...node,
      props: { ...node.props, text: `Current recorded balance: ${balance}` } }
    if (id === 'balance_adjust' && node.id === 'paragraph_825') return { ...node,
      props: { ...node.props, text: 'The dated adjustment and your reason remain in balance history.' } }
    return node
  })
  if (id === 'business_accounts') {
    const totals = new Map<string, number>()
    for (const child of financeAccounts(session).filter(item => !item.archived && item.parentId === 'business')) {
      totals.set(child.currency, (totals.get(child.currency) ?? 0) + accountBalanceMinor(session, child.id))
    }
    screen = appendFinanceContent(screen, [{ id: 'ledger-parent-balances', component: 'section', children: [
      { id: 'ledger-parent-balances-heading', component: 'heading', props: {
        level: 3, textKey: 'accountPresentation.childBalances' } },
      { id: 'ledger-parent-balances-values', component: 'table',
        presentation: { kind: 'facts', label: 'c0', value: 'c1', numericRows: [...totals.keys()].map((_, index) => index) },
        props: { columns: [{ key: 'c0', label: '' }, { key: 'c1', label: '' }],
          rows: [...totals].map(([currency, minor]) => ({ c0: currency,
            c1: financeMoney(ledgerAmount(minor, currency), currency) })) } },
    ] }])
  }
  return screen
}
