import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { createMcpSecretResolver, createPgSecretStore } from '@nessie/mcp-manage'
import { createFinanceHumanAuthority } from './finance-authority.fixture.js'
import { createFinanceBooksService } from '../src/services/finance-books/service.js'
import { registerFinanceBooksRoutes } from '../src/routes/finance-books.js'
import type { RouteDeps } from '../src/routes/types.js'
import { createXeroDouble } from '../../packages/xero-connect/test/xero-double.js'

export const booksDbAvailable = Boolean(process.env.DATABASE_URL
  && new URL(process.env.DATABASE_URL).pathname.includes('clients_finance'))
/** Synthetic declarations only. Real canonical actor, encrypted store, resolver and pinned sender. */
export const createBooksFixture = async (nativeBooksId = randomUUID()) => {
  assert.ok(booksDbAvailable, 'Use a dedicated migrated clients_finance database')
  const url = new URL(process.env.DATABASE_URL!)
  url.searchParams.set('connection_limit', '8')
  const prisma = new PrismaClient({ datasources: { db: { url: url.href } } })
  let closeHuman: (() => Promise<void>) | undefined
  try {
  const suffix = randomUUID()
  const user = await prisma.user.create({ data: { superAdmin: true, uoaSub: 'books-user-' + suffix } })
  const org = await prisma.organization.create({ data: { externalOrgId: 'books-org-' + suffix } })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Synthetic books test' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Synthetic team A',
    externalOrgId: org.externalOrgId, externalTeamId: 'books-team-a-' + suffix } })
  const sibling = await prisma.team.create({ data: { projectId: project.id, name: 'Synthetic team B',
    externalOrgId: org.externalOrgId, externalTeamId: 'books-team-b-' + suffix } })
  const original = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: user.id, roles: ['member'] },
    tenant: { organizationId: org.id, teamId: team.id },
    actionContext: { requestId: suffix, uoaIdentity: { subject: user.uoaSub!, tokenVersion: 1,
      organizationId: org.externalOrgId!, teamId: team.externalTeamId! } },
  })
  const human = await createFinanceHumanAuthority(prisma, original, [team.externalTeamId!, sibling.externalTeamId!])
  closeHuman = human.close
  const state = { actor: await human.admit(), providerStatus: 200, nativeBooksId,
    providerConnectionId: randomUUID(), updatedDateUtc: '2026-11-08T00:00:00Z', omitIdentity: false }
  const catalog = await prisma.mcpCatalogEntry.create({ data: { organizationId: org.id,
    ownerUserId: user.id, label: 'Synthetic Xero', displayName: 'Synthetic Xero', name: 'books-fixture-' + suffix,
    protocol: 'http', createdBy: user.id, slug: 'books-fixture-' + suffix, description: 'Synthetic books ownership fixture', authMethod: 'oauth2',
    defaultTransportConfig: { transport: 'first_party', provider: 'xero' }, authConfig: {},
    visibility: 'public', status: 'published', moderationState: 'approved' } })
  const connection = await prisma.mcpServerInstance.create({ data: { organizationId: org.id,
    catalogEntryId: catalog.id, installedBy: user.id, scopeType: 'team', scopeId: team.id,
    lifecycleState: 'active', transportConfig: { tenant: { id: nativeBooksId, name: 'Untrusted stored label' } } } })
  const encryption = 'books-test-' + suffix
  const store = createPgSecretStore(prisma, encryption)
  const credentialRef = await store.put({ accessToken: 'synthetic-xero-token' })
  await prisma.mcpServerCredentialOverride.create({ data: { instanceId: connection.id,
    principalType: 'user', principalId: user.id, credentialRef } })
  const hooks = { beforeResponse: null as null | (() => Promise<void>) }
  const transport = createXeroDouble(request => {
    assert.equal(request.method, 'GET')
    assert.equal(request.url, 'https://api.xero.com/connections', 'no ledger or alternative destination')
    assert.equal(request.headers.authorization, 'Bearer synthetic-xero-token')
    assert.equal(request.headers['xero-tenant-id'], undefined)
    return { status: state.providerStatus, json: state.providerStatus === 200 ? [{
      tenantId: state.nativeBooksId, tenantName: 'Provider books', tenantType: 'ORGANISATION',
      ...(!state.omitIdentity ? { id: state.providerConnectionId, createdDateUtc: '2026-10-01T00:00:00Z',
        updatedDateUtc: state.updatedDateUtc } : {}),
    }] : { Message: 'private provider message' } }
  })
  const baseFetch = transport.http.fetchImpl!
  transport.http.fetchImpl = async (target, init) => { const response = await baseFetch(target, init)
    await hooks.beforeResponse?.(); return response }
  const deps = { prisma, secretResolver: createMcpSecretResolver(prisma, encryption), xeroHttp: transport.http }
  const service = createFinanceBooksService(deps)
  const grants = []
  for (const action of ['view', 'admin'] as const) grants.push(await prisma.policyRule.create({ data: {
    organizationId: org.id, scope: 'team', scopeId: team.id, resourceType: 'finance_books', action,
    effect: 'allow', priority: 100, createdBy: user.id,
    bindings: { create: [{ actorType: 'user', actorId: user.id }] },
  } }))
  const prepare = () => service.prepare(state.actor, connection.id)
  const declaration = async () => {
    const prepared = await prepare()
    return { contractVersion: 1 as const, key: randomUUID(), preparationId: prepared.preparationId,
      expectedGenerationId: prepared.setup.binding?.generationId ?? null, exclusiveSalesOwnership: true as const }
  }
  const app = Fastify()
  const routeDeps = { prisma, requireActorContext: () => state.actor,
    requireUserActor: (actor: typeof state.actor) => actor.actor.actorType === 'user',
    requireSuperAdmin: async () => true, parseHeaderValue: (value: string | undefined) => value,
    isJsonContentType: () => true, config: { mode: 'hosted' },
    allowedCorsOrigins: new Set(['https://app.example.test']) } as unknown as RouteDeps
  registerFinanceBooksRoutes(app, routeDeps, service)
  const close = async () => { await app.close(); await human.close(); await prisma.$disconnect() }
  return { prisma, user, org, project, team, sibling, human, state, catalog, connection, credentialRef, store,
    deps, service, grants, prepare, declaration, app, hooks, transport, close }
  } catch (error) {
    // Setup can fail before the test receives its cleanup callback. Preserve the failure and release its pool.
    try { await closeHuman?.() } finally { await prisma.$disconnect() }
    throw error
  }
}
