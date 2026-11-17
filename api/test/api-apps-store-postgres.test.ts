import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { API_APP_DEFINITIONS } from '@nessie/api-apps'
import { listStoreApps } from '@nessie/mcp-manage'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { seedAppStoreListings } from '../src/db/seed-apps.js'
import { seedPublicConnectors } from '../src/db/seed-connectors.js'

/**
 * The seeded API apps on Apps, read the way a member reads the store: listed
 * as made by Nessie, with its sign-in and connection fields, and each written
 * once from its definition. Both seeds are idempotent and write only the instance's own
 * public rows, so running them on the shared test database changes nothing
 * another suite owns.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('every API app appears on Apps as made by Nessie, from its definition', async (t) => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organizationId } }).catch(() => undefined)
    await prisma.user.delete({ where: { id: userId } }).catch(() => undefined)
    await prisma.$disconnect()
  })
  await prisma.organization.create({ data: { id: organizationId, name: `api-apps-${organizationId}` } })
  await prisma.user.create({ data: { id: userId, displayName: 'Fixture person', email: `${userId}@test.local` } })
  await prisma.organizationMember.create({ data: { organizationId, userId, role: 'member' } })
  const project = await prisma.project.create({ data: { organizationId, name: 'API apps' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'API apps' } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId } })

  await seedPublicConnectors(prisma)
  const listed = await seedAppStoreListings(prisma)
  for (const definition of API_APP_DEFINITIONS) assert.equal(listed.missing.includes(definition.slug), false)

  const actor = {
    tenant: { organizationId, teamId: team.id, projectId: project.id },
    actor: { actorType: 'user', actorId: userId, roles: ['member'] }, actionContext: {},
  } as unknown as AuthorizedActionContext
  for (const definition of API_APP_DEFINITIONS) {
    const page = await listStoreApps(prisma, actor, { query: definition.name })
    const app = page.apps.find((item) => item.id === definition.catalogId)
    assert.ok(app, `${definition.slug} is listed`)
    assert.equal(app.slug, definition.slug)
    assert.equal(app.displayName, definition.name)
    assert.equal(app.vendor, definition.vendor)
    assert.equal(app.primaryCategory, definition.categories[0])
    assert.equal(app.trustLevel, 'nessie')
    assert.equal(app.appSource, 'nessie')
    assert.equal(app.classification, 'nessie_made')
    const { auth } = definition
    // The catalogue's sign-in vocabulary: a key in the address is a pasted token (`bearer`).
    const method = auth.method === 'path_token' ? 'bearer' : auth.method
    assert.equal(app.authMethod, method)
    assert.deepEqual(app.connectionFields ?? [], definition.connectionFields)
    assert.equal(app.distribution, 'remote')

    const row = await prisma.mcpCatalogEntry.findUniqueOrThrow({ where: { id: definition.catalogId } })
    assert.deepEqual(row.defaultTransportConfig, { transport: 'first_party', provider: 'api', definition: definition.slug })
    assert.deepEqual(row.authConfig, auth.method === 'api_key'
      ? { method: 'api_key', headerName: auth.headerName, valuePrefix: auth.valuePrefix }
      : auth.method === 'oauth2'
        ? { method: 'oauth2', authorizationUrl: auth.authorizationUrl, tokenUrl: auth.tokenUrl, scopes: auth.scopes,
          resourceIndicator: false, clientSource: auth.clientSource }
        : { method })
  }
})
