import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { createMcpSecretResolver, createPgSecretStore } from '@nessie/mcp-manage'
import { createXeroDouble } from '../../packages/xero-connect/test/xero-double.js'
import { createFinanceBooksService } from '../src/services/finance-books/service.js'

export async function seedPairedBooks(prisma: PrismaClient, organizationId: string, teamId: string, userId: string,
  encryption: string) {
  const suffix = randomUUID()
  const catalog = await prisma.mcpCatalogEntry.create({ data: {
    organizationId, ownerUserId: userId, createdBy: userId, slug: 'books-paired-' + suffix,
    name: 'books-paired-' + suffix, label: 'Synthetic Xero', description: 'Synthetic Xero ownership',
    protocol: 'http', authMethod: 'oauth2', defaultTransportConfig: { transport: 'first_party', provider: 'xero' },
    authConfig: {}, visibility: 'public', status: 'published', moderationState: 'approved',
  } })
  const booksId = randomUUID()
  const connection = await prisma.mcpServerInstance.create({ data: {
    organizationId, scopeType: 'team', scopeId: teamId, installedBy: userId,
    catalogEntryId: catalog.id, lifecycleState: 'active', transportConfig: { tenant: { id: booksId, name: 'Saved Xero name' } },
  } })
  const token = 'synthetic-books-' + suffix
  const credentialRef = await createPgSecretStore(prisma, encryption).put({ accessToken: token })
  await prisma.mcpServerCredentialOverride.create({ data: {
    instanceId: connection.id, principalType: 'user', principalId: userId, credentialRef,
  } })
  const state = { providerConnectionId: randomUUID(), reads: 0 }
  const transport = createXeroDouble(request => {
    state.reads++
    assert.equal(request.url, 'https://api.xero.com/connections')
    assert.equal(request.method, 'GET')
    assert.equal(request.headers.authorization, 'Bearer ' + token)
    return { status: 200, json: [{ tenantId: booksId, tenantName: 'Actual synthetic books', tenantType: 'ORGANISATION',
      id: state.providerConnectionId, createdDateUtc: '2026-11-01T00:00:00Z', updatedDateUtc: '2026-11-01T00:00:00Z' }] }
  })
  const service = createFinanceBooksService({ prisma, secretResolver: createMcpSecretResolver(prisma, encryption),
    xeroHttp: transport.http })
  return { connection, booksId, state, service }
}
