import assert from 'node:assert/strict'
import test from 'node:test'
import { companyHistoryDownloadLifetime } from '../src/company-history-download.js'

const now = Date.parse('2026-10-13T12:00:00.000Z')
const recent = new Date(now - 60_000)
const old = new Date(now - 30 * 24 * 60 * 60_000)

test('chat download signatures cannot extend receipt, trial or fourteen-day history boundaries', () => {
  assert.equal(companyHistoryDownloadLifetime({ kind: 'local', since: null }, old, now), 60)
  assert.equal(companyHistoryDownloadLifetime({ kind: 'full', since: null,
    validUntil: new Date(now + 12_345) }, old, now), 12)
  const since = new Date(now - 14 * 24 * 60 * 60_000)
  assert.equal(companyHistoryDownloadLifetime({ kind: 'limited', since,
    validUntil: new Date(now + 60_000) }, new Date(since.getTime() + 15_999), now), 15)
  assert.throws(() => companyHistoryDownloadLifetime({ kind: 'limited', since,
    validUntil: new Date(now + 60_000) }, old, now), { code: 'HISTORY_NOT_AVAILABLE' })
  assert.equal(companyHistoryDownloadLifetime({ kind: 'unavailable', since }, recent, now), 0)
  assert.throws(() => companyHistoryDownloadLifetime({ kind: 'full', since: null,
    validUntil: new Date(now) }, old, now), { code: 'HISTORY_ACCESS_UNAVAILABLE' })
  assert.equal(companyHistoryDownloadLifetime({ kind: 'full', since: null,
    validUntil: new Date(now) }, recent, now), 0)
})
