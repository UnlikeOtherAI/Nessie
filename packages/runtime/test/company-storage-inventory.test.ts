import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import {
  COMPANY_CONTENT_TABLES, COMPANY_NON_CONTENT_MODELS,
} from '../src/company-content-inventory.js'
import { companyContentMeasurementSql } from '../src/company-storage-measurement.js'

test('every schema model has one reviewed storage classification', async () => {
  const schema = await readFile(new URL('../../../api/prisma/schema.prisma', import.meta.url), 'utf8')
  const models = [...schema.matchAll(/^model (\w+) \{/gm)].map(match => match[1]).sort()
  const classified = [...COMPANY_CONTENT_TABLES.map(entry => entry.model), ...COMPANY_NON_CONTENT_MODELS].sort()
  assert.deepEqual(classified, models,
    'New persisted records require an explicit customer-content/ownership or non-content decision.')
})

test('content ownership paths and binary columns name actual schema fields', async () => {
  const schema = await readFile(new URL('../../../api/prisma/schema.prisma', import.meta.url), 'utf8')
  const tables = new Map([...schema.matchAll(/^model \w+ \{([\s\S]*?)^\}/gm)].map(match => {
    const body = match[1] ?? ''
    return [body.match(/@@map\("([^"]+)"\)/)?.[1], body]
  }))
  for (const entry of COMPANY_CONTENT_TABLES) {
    assert.ok(tables.has(entry.table), entry.table)
    let table = entry.table
    for (const step of entry.path) {
      const body = tables.get(table) ?? ''
      assert.ok(body.includes(`@map("${step.column}")`)
        || new RegExp(`^\\s*${step.column}\\s`, 'm').test(body), `${table}.${step.column}`)
      if (step.target) {
        assert.ok(tables.has(step.target), step.target)
        table = step.target
      }
    }
    for (const column of entry.binary) assert.ok((tables.get(entry.table) ?? '').includes(`@map("${column}")`)
      || new RegExp(`^\\s*${column}\\s+Bytes`, 'm').test(tables.get(entry.table) ?? ''))
  }
})

test('measurement binds every company predicate and counts binary bytes outside JSON', () => {
  const query = companyContentMeasurementSql('company-id')
  assert.equal(query.values.length, COMPANY_CONTENT_TABLES.length)
  assert.ok(query.values.every(value => value === 'company-id'))
  assert.ok(query.text.includes('octet_length(c."screenshot")'))
  assert.ok(query.text.includes("to_jsonb(c) - 'screenshot'"))
  assert.ok(!query.text.includes('deleted_at IS NULL'), 'Hidden and retained deleted content still counts.')
})

test('saved settings, conversation outcomes, versions and generated results are customer content', () => {
  const required = ['UserStatusRule', 'ScopedSetting', 'CommsConversation', 'ProductIntegrationRun',
    'KnowledgePageVersion', 'RunDocumentChunk', 'TaskSetItemRevision', 'CommsMetaComment', 'ToolCall',
    'RunWorkerContext', 'AgentBrowserTab', 'ExecutorCommand', 'InferenceRoutingProfileRevision']
  for (const model of required) assert.ok(COMPANY_CONTENT_TABLES.some(entry => entry.model === model), model)
})
