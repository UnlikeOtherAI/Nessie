import assert from 'node:assert/strict'
import test from 'node:test'
import type { ExecutorSubscription } from '@nessie/schemas'
import { dashboardAccounts, headlineWindow, historyPath, type DashboardReading } from '../src/components/features/dev/dashboard/dashboard-model'

const subscription = (overrides: Partial<ExecutorSubscription> = {}): ExecutorSubscription => ({
  provider: 'claude', account: 'person@example.test', plan: 'Max', status: 'ready',
  checkedAt: '2026-11-07T12:00:00.000Z', windows: [
    { id: 'short', kind: 'session', remainingPercent: 90, resetsAt: null },
    { id: 'weekly', kind: 'weekly', remainingPercent: 20, resetsAt: null },
  ], ...overrides,
})
const reading = (id: string, subscriptions: ExecutorSubscription[], visible = true): DashboardReading => ({
  computer: { id, label: id, status: 'online' }, online: true, stale: false, loading: false, error: false,
  subscriptionsVisible: visible, snapshot: { subscriptions } as NonNullable<DashboardReading['snapshot']>,
})

test('one allowance across computers uses the freshest reading, never the largest or a sum', () => {
  const older = subscription({ account: ' PERSON@example.test ', checkedAt: '2026-11-07T11:59:00.000Z' })
  const newer = subscription({ windows: [{ id: 'weekly', kind: 'weekly', remainingPercent: 12, resetsAt: null }] })
  const accounts = dashboardAccounts([reading('Mac', [older]), reading('Maxis', [newer])])
  assert.equal(accounts.length, 1)
  assert.deepEqual(accounts[0]?.computers.map(value => value.label), ['Mac', 'Maxis'])
  assert.equal(headlineWindow(accounts[0]!.subscription)?.remainingPercent, 12)
})

test('provider, account and workspace distinguish allowances, while legacy unscoped rows join only an unambiguous workspace', () => {
  const a = subscription({ workspaceKey: 'a' })
  const b = subscription({ workspaceKey: 'b' })
  assert.equal(dashboardAccounts([reading('Mac', [a]), reading('Maxis', [subscription()])]).length, 1)
  assert.equal(dashboardAccounts([reading('Mac', [a]), reading('Maxis', [b]), reading('Linux', [subscription()])]).length, 3)
  assert.equal(dashboardAccounts([reading('Mac', [a, subscription({ provider: 'codex' }),
    subscription({ account: 'another@example.test' })])]).length, 3)
})

test('unknown accounts stay separate; fingerprints deduplicate; hidden accounts never enter the result', () => {
  const unknown = subscription({ account: null })
  assert.equal(dashboardAccounts([reading('Mac', [unknown]), reading('Maxis', [unknown])]).length, 2)
  assert.equal(dashboardAccounts([reading('Mac', [unknown, unknown])]).length, 2)
  const known = subscription({ account: null, accountKey: 'same-opaque-identity' })
  assert.equal(dashboardAccounts([reading('Mac', [known]), reading('Maxis', [known])]).length, 1)
  assert.deepEqual(dashboardAccounts([reading('Mac', [known], false)]), [])
  const missing = subscription({ account: null, windows: [], status: 'not_installed' })
  assert.deepEqual(dashboardAccounts([reading('Mac', [missing])]), [])
})

test('a stable provider identity bridges an unavailable email without combining ambiguous identities', () => {
  const known = subscription({ provider: 'cursor', accountKey: 'same-provider-person' })
  const unnamed = subscription({ provider: 'cursor', account: null, accountKey: 'same-provider-person',
    checkedAt: '2026-11-07T12:01:00.000Z', windows: [{ id: 'monthly', kind: 'monthly', remainingPercent: 10, resetsAt: null }] })
  const pooled = dashboardAccounts([reading('Mac', [known]), reading('Maxis', [unnamed])])
  assert.equal(pooled.length, 1)
  assert.equal(pooled[0]?.subscription.account, 'person@example.test')
  assert.equal(pooled[0]?.subscription.windows[0]?.remainingPercent, 10)
  assert.equal(unnamed.account, null, 'aggregation never mutates a cached source response')
  const ambiguous = subscription({ ...known, account: 'different@example.test' })
  assert.equal(dashboardAccounts([reading('Mac', [known]), reading('Maxis', [ambiguous]), reading('Other', [unnamed])]).length, 3)
  assert.equal(dashboardAccounts([reading('Mac', [subscription({ provider: 'grok', account: 'same@example.test' }),
    subscription({ provider: 'grok_build', account: 'same@example.test' })])]).length, 2)
})

test('weekly is the headline and graph gaps never become invented zero samples', () => {
  assert.equal(headlineWindow(subscription())?.id, 'weekly')
  const point = (second: number, cpu: number | null) => ({
    at: new Date(1_800_000_000_000 + second * 1000).toISOString(), cpu, gpu: null,
  })
  const path = historyPath([point(0, 50), point(3, null), point(6, 40), point(20, 60)], 'cpu')
  assert.equal((path.match(/M/g) ?? []).length, 3)
  assert(!path.includes(',100'))
  assert.equal(historyPath([point(0, null)], 'gpu'), '')
})
