import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { accountAdvantage, bestAccount, describeCatalogAllowances, monitorAllowance,
  type AccountReadings } from './dev-ticket-accounts.js'
import { betterPlaces } from './dev-ticket-placement.js'

type Place = Parameters<typeof betterPlaces>[2][number]

const place = (environmentId: string, cpu: number) => ({
  active: 1, other: { environmentId },
  machine: { sessions: { running: 1, limit: 4 }, load: { cpu, memoryUsedBytes: 1, memoryTotalBytes: 4 } },
}) as unknown as Place
const names = (places: Place[]) => places.map(p => p.other.environmentId)

test('a run is sent to a less loaded Computer once and never back', () => {
  const run = {}
  const [busy, idle] = [place('first', 95), place('second', 20)]
  assert.deepEqual(names(betterPlaces(run, 'ticket', [busy, idle], busy)), ['second'])

  // Both loads moved before the run followed the suggestion.
  const [calm, loaded] = [place('first', 20), place('second', 95)]
  assert.deepEqual(names(betterPlaces(run, 'ticket', [calm, loaded], loaded)), [])
  assert.deepEqual(names(betterPlaces(run, 'ticket', [busy, idle], busy)), [], 'nor to one it came from')

  assert.deepEqual(names(betterPlaces(run, 'other ticket', [calm, loaded], loaded)), ['first'])
  assert.deepEqual(names(betterPlaces({}, 'ticket', [calm, loaded], loaded)), ['first'])
  assert.deepEqual(names(betterPlaces(undefined, 'ticket', [calm, loaded], loaded)), ['first'])
})

test('a run may still be sent to a third Computer, the best one first', () => {
  const run = {}
  const places = [place('first', 95), place('second', 40), place('third', 20)]
  assert.deepEqual(names(betterPlaces(run, 'ticket', places, places[0]!)), ['third', 'second'])
  const moved = [place('first', 10), place('second', 40), place('third', 95)]
  assert.deepEqual(names(betterPlaces(run, 'ticket', moved, moved[2]!)), ['second'])
})

test('bestAccount balances same-driver accounts across different plan groups (200 vs 500)', () => {
  const now = Date.parse('2026-12-29T10:00:00Z')
  const env = 'env-minis'
  const key = (instance: string) => createHash('sha256').update(JSON.stringify(['codex', `${env}:${instance}`])).digest('hex')
  const reading = (instance: string, remainingPercent: number, comparableGroup: number | null) => ({
    providerKey: key(instance),
    comparableGroup,
    remainingPercent,
    checkedAt: '2026-12-29T09:59:30Z',
    expiresAt: '2026-12-29T10:04:00Z',
  })
  const accounts = [
    { driver: 'codex', instance: 'codex-200' },
    { driver: 'codex', instance: 'codex-500' },
  ]
  const usage: AccountReadings = {
    remoteEnvironmentId: env,
    allowances: [reading('codex-200', 57, 0), reading('codex-500', 78, 1)],
    readings: [],
  }
  assert.equal(bestAccount(accounts, usage, () => false, now)?.instance, 'codex-500')
  assert.equal(bestAccount([...accounts].reverse(), usage, () => false, now)?.instance, 'codex-500')

  const unknownPlan: AccountReadings = {
    remoteEnvironmentId: env,
    allowances: [reading('codex-200', 57, null), reading('codex-500', 78, null)],
    readings: [],
  }
  assert.equal(bestAccount(accounts, unknownPlan, () => false, now)?.instance, 'codex-500')
})

test('monitorAllowance falls back to hashed single-instance readings and enforces shared floor', () => {
  const now = Date.parse('2026-12-29T10:00:00Z')
  const hostReading = {
    provider: 'codex',
    sourceKey: 'sha256-native-user-home',
    shared: 'seat-200',
    checkedAt: '2026-12-29T09:59:40Z',
    remainingPercent: 57,
    subscriptionsIncomplete: false,
  }
  assert.equal(monitorAllowance('codex', 'codex', [hostReading], undefined, [hostReading], now, false), undefined)
  assert.deepEqual(
    monitorAllowance('codex', 'codex', [hostReading], undefined, [hostReading], now, true),
    { remainingPercent: 57, shared: 'seat-200' },
  )
  const lowerPeer = { ...hostReading, sourceKey: 'other-host', remainingPercent: 42 }
  assert.deepEqual(
    monitorAllowance('codex', 'codex', [hostReading], undefined, [hostReading, lowerPeer], now, true),
    { remainingPercent: 42, shared: 'seat-200' },
  )
})

test('describeCatalogAllowances ranks same-driver accounts across Computers (including monitor-only hosts)', () => {
  const now = Date.parse('2026-12-29T10:00:00Z')
  const minisReading = {
    provider: 'codex', sourceKey: 'hashed-minis', shared: 'seat-200',
    checkedAt: '2026-12-29T09:59:40Z', remainingPercent: 57, subscriptionsIncomplete: false,
  }
  const maxisReading = {
    provider: 'codex', sourceKey: 'hashed-maxis', shared: 'seat-500',
    checkedAt: '2026-12-29T09:59:40Z', remainingPercent: 78, subscriptionsIncomplete: false,
  }
  const minisChoice = { driver: 'codex', choiceId: 'minis-codex' } as {
    driver: string; choiceId: string; allowance?: 'unknown' | 'exhausted' | 'remaining'; allowanceRank?: number
  }
  const maxisChoice = { driver: 'codex', choiceId: 'maxis-codex' } as typeof minisChoice
  const all = [minisReading, maxisReading]
  describeCatalogAllowances([
    {
      envKey: 'env-minis',
      choices: [minisChoice],
      ids: new Map([['minis-codex', 'codex']]),
      usage: { remoteEnvironmentId: 't3-minis', allowances: [], readings: [minisReading] },
      all,
    },
    {
      envKey: 'env-maxis',
      choices: [maxisChoice],
      ids: new Map([['maxis-codex', 'codex']]),
      usage: { remoteEnvironmentId: 't3-maxis', allowances: [], readings: [maxisReading] },
      all,
    },
  ], now)
  assert.equal(maxisChoice.allowance, 'remaining')
  assert.equal(maxisChoice.allowanceRank, 1)
  assert.equal(minisChoice.allowance, 'remaining')
  assert.equal(minisChoice.allowanceRank, 2)
})

test('accountAdvantage requires margin across distinct accounts and ignores same shared account', () => {
  assert.equal(accountAdvantage({ remainingPercent: 57, shared: 'seat-200' }, { remainingPercent: 78, shared: 'seat-500' }), true)
  assert.equal(accountAdvantage({ remainingPercent: 57, shared: 'seat-200' }, { remainingPercent: 60, shared: 'seat-500' }), false)
  assert.equal(accountAdvantage({ remainingPercent: 57, shared: 'same-seat' }, { remainingPercent: 78, shared: 'same-seat' }), false)
  assert.equal(accountAdvantage(undefined, { remainingPercent: 78, shared: 'seat-500' }), true)
  assert.equal(accountAdvantage(undefined, { remainingPercent: 1, shared: 'seat-low' }), false)
  assert.equal(accountAdvantage({ remainingPercent: 78, shared: 'seat-500' }, { remainingPercent: 0, shared: 'seat-200' }), false)
})

test('describeCatalogAllowances respects hostDriverCounts on focused single-choice pages', () => {
  const now = Date.parse('2026-12-29T10:00:00Z')
  const nativeReading = {
    provider: 'codex', sourceKey: 'hashed-native', shared: 'seat-native',
    checkedAt: '2026-12-29T09:59:40Z', remainingPercent: 0, subscriptionsIncomplete: false,
  }
  const focusedChoice = { driver: 'codex', choiceId: 'second-codex' } as {
    driver: string; choiceId: string; allowance?: 'unknown' | 'exhausted' | 'remaining'; allowanceRank?: number
  }
  describeCatalogAllowances([{
    envKey: 'env-multi',
    choices: [focusedChoice],
    ids: new Map([['second-codex', 'codex-2']]),
    usage: { remoteEnvironmentId: 't3-multi', allowances: [], readings: [nativeReading] },
    all: [nativeReading],
    hostDriverCounts: new Map([['codex', 2]]),
  }], now)
  assert.equal(focusedChoice.allowance, 'unknown', 'a second instance on a multi-account host must not inherit the native 0% reading')
})
