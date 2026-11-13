import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'

import { recordConnectorUsage, type ConnectorUsage } from '../src/connector-usage.js'

const fixture = () => {
  const rows: Record<string, unknown>[] = []
  const prisma = { connectorUsageEvent: { create: async ({ data }: { data: Record<string, unknown> }) => {
    rows.push(data)
    return {}
  } } } as unknown as PrismaClient
  return { rows, record: (event: ConnectorUsage) => recordConnectorUsage(prisma, {
    attribution: { organizationId: 'org', actorId: 'actor', teamId: 'team' }, event,
  }) }
}

test('DeepWater product and target markers enforce operational-only metering at the write boundary', async () => {
  for (const event of [
    { connectorType: 'mcp' as const, metadata: { productSlug: 'deep-water', metering: 'billable', toolCallId: 'call' } },
    { connectorType: 'other' as const, target: 'deep-water' },
  ]) {
    const f = fixture()
    await f.record(event)
    assert.equal(f.rows.length, 1)
    assert.equal((f.rows[0]?.metadata as Record<string, unknown>).metering, 'operational_only')
    assert.equal(f.rows[0]?.costAmount, null)
    assert.equal(f.rows[0]?.costCurrency, null)
  }
})

test('DeepWater amounts, including zero, and currencies are refused before writing', async () => {
  for (const commercial of [{ costAmount: 0 }, { costAmount: 1 }, { costCurrency: 'USD' }]) {
    const f = fixture()
    await assert.rejects(f.record({ connectorType: 'mcp', metadata: { productSlug: 'deep-water' }, ...commercial }),
      /UOA is authoritative/)
    assert.equal(f.rows.length, 0)
  }
})

test('ordinary connector metering is unchanged', async () => {
  const f = fixture()
  await f.record({ connectorType: 'storage', costAmount: 1, costCurrency: 'USD' })
  assert.equal(f.rows[0]?.costAmount, 1)
  assert.equal((f.rows[0]?.metadata as Record<string, unknown>).metering, 'billable')
})
