import assert from 'node:assert/strict'
import test from 'node:test'
import { companyStorageMeasured, companyStorageExpansionMeasured } from '../src/company-storage.js'

test('a failed daily scan retains measured usage but cannot authorize another paid storage allocation', () => {
  const now = Date.parse('2026-10-13T12:00:00.000Z')
  const usage = { blobBytes: 999n, databaseBytes: 100n, databaseMeasureVersion: 1,
    databaseMeasuredAt: new Date(now - 24 * 60 * 60_000), revision: 8n }
  assert.equal(companyStorageMeasured(usage, now), true, 'the complete previous measure remains readable')
  assert.equal(companyStorageExpansionMeasured(usage, now), false, 'the scheduled scan is due before new paid capacity')
  assert.equal(companyStorageExpansionMeasured({ ...usage,
    databaseMeasuredAt: new Date(now - 24 * 60 * 60_000 + 1) }, now), true)
  assert.equal(companyStorageExpansionMeasured({ ...usage, databaseBytes: null }, now), false)
  assert.equal(companyStorageExpansionMeasured({ ...usage, databaseMeasureVersion: 2 }, now), false)
  assert.equal(companyStorageExpansionMeasured({ ...usage, databaseMeasuredAt: new Date(now + 1) }, now), false)
})
