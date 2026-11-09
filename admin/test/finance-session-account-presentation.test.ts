import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { projectLedgerAccounts } from '../src/components/features/finance/ledger-account-presentation'
import { sharedFinanceFieldErrors } from '../src/components/features/finance/finance-field-errors'
import { financeAccount, accountBalanceMinor, financeMovements, ledgerAmount } from '../src/components/features/finance/ledger-model'
import { financeMoney } from '../src/components/features/finance/finance-records'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'

const screens = JSON.parse(readFileSync(new URL('../src/components/features/finance/data/desktop.json',
  import.meta.url), 'utf8')) as Record<string, MockScreen>
const initial = (): FinanceSession => ({ state: {}, records: initialFinanceRecords(), fields: {}, savedFields: {},
  epoch: 0, menuScreen: 'accounts' })
const nodes = (items: MockNode[]): MockNode[] => items.flatMap(node => [node, ...nodes(node.children ?? [])])
const view = (id: string, session: FinanceSession) => nodes(projectLedgerAccounts(screens[id]!, id, session).content)

test('account errors identify the rejected control within its own editor', () => {
  const session = initial()
  const cases = [
    ['account_new', 'required', 'input_727'], ['account_new', 'amount', 'input_731'],
    ['account_new', 'date', 'input_732'], ['child_account_new', 'required', 'input_3360'],
    ['child_account_new', 'amount', 'input_3363'], ['account_edit', 'required', 'input_800'],
    ['account_card_edit', 'required', 'input_2908'], ['account_card_edit', 'amount', 'input_2909'],
    ['balance_adjust', 'required', 'input_824'], ['balance_adjust', 'amount', 'input_823'],
  ] as const
  for (const [screen, key, id] of cases) {
    session.records.ledger.error = { screen, key }
    assert.deepEqual(sharedFinanceFieldErrors(screen, session), { [id]: `ledgerValidation.${key}` })
    assert.deepEqual(sharedFinanceFieldErrors('account_card', session), {})
  }
  session.records.ledger.error = undefined
  assert.deepEqual(sharedFinanceFieldErrors('account_new', session), {})
})

test('immutable currency guidance reads the selected saved account rather than a draft', () => {
  const session = initial()
  session.records.ledger.accounts.custom = { id: 'custom', name: 'Saved USD', currency: 'USD', type: 'Cash',
    date: '2026-11-06', opening: '25.50', archived: false }
  session.records.ledger.selectedAccountId = 'custom'
  session.fields['account_new:select_730'] = 'EUR'
  const guidance = view('account_edit', session).find(node => node.id === 'paragraph_802')!
  assert.equal(guidance.props?.textKey, 'accountPresentation.currencyFixed')
  assert.deepEqual(guidance.props?.textValues, { currency: 'USD' })
})

test('an archived Old cash box opens its restore task and keeps its stable account identity', () => {
  const session = initial()
  const before = structuredClone(session)
  const row = view('accounts_archived', session).find(node => node.id === 'ledger-account-old-cash')!
  assert.deepEqual(row.interaction, [
    { type: 'set_state', stateKey: 'finance_account', value: 'old-cash' },
    { type: 'navigation', targetRoute: 'account_restore' },
  ])
  assert.deepEqual(session, before)
  session.records.ledger.accounts['old-cash']!.archived = false
  const active = view('accounts', session).find(node => node.id === 'ledger-account-old-cash')!
  assert.equal(active.interaction?.at(-1)?.targetRoute, 'old_cash_account')
  assert.equal(view('accounts_archived', session).some(node => node.id === 'ledger-account-old-cash'), false)
})

test('child facts and currency groups reuse committed accounts and balances without mutation', () => {
  const session = initial()
  session.records.ledger.accounts.child = { id: 'child', name: 'Daily cash', currency: 'GBP', type: 'Cash',
    parentId: 'business', date: '2026-11-06', opening: '37.50', archived: false }
  session.records.ledger.childAccountId = 'child'
  session.fields['child_account_new:input_3363'] = '999.00'
  const before = structuredClone(session)
  const facts = view('child_account', session).find(node => node.id === 'paragraph_3383')!
  assert.equal(facts.presentation?.kind, 'facts')
  assert.deepEqual((facts.props?.rows as { c1: string }[]).map(row => row.c1), ['Business accounts', 'GBP', '£37.50'])
  const parent = view('business_accounts', session).find(node => node.id === 'ledger-parent-balances-values')!
  const rows = parent.props?.rows as { c0: string; c1: string }[]
  assert.deepEqual(rows.map(row => row.c0).sort(), ['EUR', 'GBP'])
  for (const { c0: currency, c1: value } of rows) {
    const minor = Object.values(session.records.ledger.accounts).filter(account => account.parentId === 'business'
      && !account.archived && account.currency === currency)
      .reduce((sum, account) => sum + accountBalanceMinor(session, account.id), 0)
    assert.equal(value, financeMoney(ledgerAmount(minor, currency), currency))
  }
  assert.deepEqual(session, before)
  assert.equal(financeAccount(session, 'child')?.opening, '37.50')
  assert.deepEqual(financeMovements(session), financeMovements(before))
})
