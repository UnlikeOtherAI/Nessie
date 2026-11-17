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
 * as made by Nessie, connected with a key, and each written once from its
 * definition. Both seeds are idempotent and write only the instance's own
 * public rows, so running them on the shared test database changes nothing
 * another suite owns.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('both API apps appear on Apps as made by Nessie, from their definitions', async (t) => {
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
    assert.equal(app.authMethod, 'api_key')
    assert.equal(app.distribution, 'remote')

    const row = await prisma.mcpCatalogEntry.findUniqueOrThrow({ where: { id: definition.catalogId } })
    assert.deepEqual(row.defaultTransportConfig, { transport: 'first_party', provider: 'api', definition: definition.slug })
    assert.deepEqual(row.authConfig, definition.auth.method === 'api_key'
      ? { method: 'api_key', headerName: definition.auth.headerName, valuePrefix: definition.auth.valuePrefix }
      : { method: 'bearer' })
  }
})
