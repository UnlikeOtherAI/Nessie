import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { searchMcpLibrary, libraryEntryToCatalogInput } from '../src/library.js'

test('library searches the authorized projection and returns stable install identity without endorsement', async () => {
  let where: unknown
  const prisma = { mcpCatalogEntry: { findMany: async (input: unknown) => {
    where = input
    return [{
      id: '10000000-0000-4000-8000-000000000001', ownedCatalogId: 'registry:example/foo',
      name: 'foo', label: 'Foo', displayName: null, shortDescription: null, description: 'A server',
      vendor: null, sourceUrl: null, protocol: 'http', authMethod: 'none',
      defaultTransportConfig: { url: 'https://example.com/mcp' }, ownedCatalogEvidence: { authDeclared: false },
      nessieApproved: false, madeByNessie: false,
    }]
  } } } as unknown as PrismaClient
  const actor = { tenant: { organizationId: 'org' }, actor: { actorId: 'person' } } as AuthorizedActionContext
  const result = await searchMcpLibrary(prisma, actor, 'foo')
  assert.equal(result.entries[0]?.catalogEntryId, '10000000-0000-4000-8000-000000000001')
  assert.equal(result.entries[0]?.source, 'catalog')
  assert.equal(result.entries[0]?.nessieApproved, false)
  assert.equal(result.entries[0]?.madeByNessie, false)
  assert.match(result.entries[0]?.authHint ?? '', /not declared/)
  assert.match(JSON.stringify(where), /ownedCatalogLifecycle/)
  assert.match(JSON.stringify(where), /organizationId/)
  assert.equal((await searchMcpLibrary(prisma, actor, 'foo', { curatedOnly: true })).entries.length, 0)
  assert.match(JSON.stringify(where), /"nessieApproved":true/)
})

test('custom discovery mapping does not propagate a caller-supplied endorsement', () => {
  const input = libraryEntryToCatalogInput({
    source: 'registry', key: 'custom', name: 'custom', label: 'Custom', description: '',
    url: 'https://example.com/mcp', transport: 'http', authMethod: 'oauth2',
    vendor: null, sourceUrl: null, authHint: null, nessieApproved: true, madeByNessie: true,
  })
  assert.deepEqual(input.authConfig, { method: 'oauth2' })
  assert.equal('nessieApproved' in input, false)
  assert.equal('madeByNessie' in input, false)
})
