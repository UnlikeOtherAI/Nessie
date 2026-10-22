import assert from 'node:assert/strict'
import test from 'node:test'
import type { SpreadsheetServiceDeps } from '../src/spreadsheet/deps.js'
import { listSpreadsheetVersions } from '../src/spreadsheet/agent-versions.js'

const userId = '84000000-0000-4000-8000-000000000001'
const agentId = '84000000-0000-4000-8000-000000000002'
const rows = [
  { id: 'v1', authorId: userId, authorType: 'user', versionNumber: 1,
    createdAt: new Date('2026-10-22T12:00:00.000Z'), changeComment: null },
  { id: 'v2', authorId: agentId, authorType: 'agent', versionNumber: 2,
    createdAt: new Date('2026-10-22T12:00:00.000Z'), changeComment: null },
]
const service = (personNames?: SpreadsheetServiceDeps['personNames']) => ({ personNames,
  prisma: {
    knowledgePageVersion: { findMany: async () => rows },
    agent: { findMany: async () => [{ id: agentId, name: 'Researcher' }] },
    user: { findMany: async () => { throw new Error('A spreadsheet cannot read a durable human profile') } },
  },
}) as unknown as SpreadsheetServiceDeps

test('spreadsheet authors use the owning request reader and retain exact principal ids', async () => {
  const requested: string[][] = []
  const result = await listSpreadsheetVersions(service(async ids => {
    requested.push([...ids])
    return new Map([[userId,'Current UOA name']])
  }), { organizationId: 'org', pageId: 'page' })
  assert.deepEqual(requested,[[userId]])
  assert.deepEqual(result.versions[0].author,{ type: 'user', id: userId, name: 'Current UOA name' })
  assert.deepEqual(result.versions[1].author,{ type: 'agent', id: agentId, name: 'Researcher' })
})

test('context-free spreadsheet history retains the principal without inventing a human label', async () => {
  const result = await listSpreadsheetVersions(service(), { organizationId: 'org', pageId: 'page' })
  assert.deepEqual(result.versions[0].author,{ type: 'user', id: userId, name: null })
})
