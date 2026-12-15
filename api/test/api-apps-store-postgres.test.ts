import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { listStoreApps, syncNessieApps } from '@nessie/mcp-manage'
import type { NessieApiAppEntry } from '@nessie/nessie-apps'
import { loadNessieAppManifest } from '@nessie/nessie-apps/load'
import { appTrustState, type AuthorizedActionContext } from '@nessie/schemas'

/**
 * The API apps on Apps, read the way a member reads the store after the
 * deploy-time sync: listed as made by Nessie, with its sign-in and connection
 * fields, and each written once from its manifest definition. The sync writes
 * only the instance's own rows from the whole manifest, so running it on the
 * shared test database changes nothing another suite owns.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('every API app appears on Apps as made by Nessie, from its manifest definition', async (t) => {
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

  const manifest = loadNessieAppManifest()
  await syncNessieApps(prisma, manifest, { deepCrmMcpUrl: 'https://api.deepcrm.live/mcp' })
  const definitions = manifest.entries
    .filter((entry): entry is NessieApiAppEntry => entry.kind === 'api').map((entry) => entry.definition)
  assert.ok(definitions.length >= 14)

  const actor = {
    tenant: { organizationId, teamId: team.id, projectId: project.id },
    actor: { actorType: 'user', actorId: userId, roles: ['member'] }, actionContext: {},
  } as unknown as AuthorizedActionContext
  for (const definition of definitions) {
    const page = await listStoreApps(prisma, actor, { query: definition.name })
    const app = page.apps.find((item) => item.id === definition.catalogId)
    assert.ok(app, `${definition.slug} is listed`)
    assert.equal(app.slug, definition.slug)
    assert.equal(app.displayName, definition.name)
    assert.equal(app.vendor, definition.vendor)
    assert.equal(app.primaryCategory, definition.categories[0])
    assert.equal(app.trustLevel, 'nessie')
    assert.equal(app.appSource, 'nessie')
    assert.equal(app.nessieApp, 'api')
    assert.equal(appTrustState(app), 'made')
    const { auth } = definition
    // The catalogue's sign-in vocabulary: a key in the address is a pasted token (`bearer`).
    const method = auth.method === 'path_token' ? 'bearer' : auth.method
    assert.equal(app.authMethod, method)
    assert.deepEqual(app.connectionFields ?? [], definition.connectionFields)
    assert.equal(app.distribution, 'remote')

    const row = await prisma.mcpCatalogEntry.findUniqueOrThrow({ where: { id: definition.catalogId } })
    // The reviewed definition travels on the row; no request reads the manifest files.
    assert.deepEqual(row.defaultTransportConfig,
      { transport: 'first_party', provider: 'api', definition: definition.slug, app: definition })
    assert.equal(row.nessieAppKind, 'api')
    assert.deepEqual(row.authConfig, auth.method === 'api_key'
      ? { method: 'api_key', headerName: auth.headerName, valuePrefix: auth.valuePrefix }
      : auth.method === 'oauth2'
        ? { method: 'oauth2', authorizationUrl: auth.authorizationUrl, tokenUrl: auth.tokenUrl, scopes: auth.scopes,
          resourceIndicator: false, clientSource: auth.clientSource }
        : { method })
  }
})
