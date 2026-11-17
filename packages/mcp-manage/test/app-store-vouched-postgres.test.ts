import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient, type Prisma } from '@prisma/client'
import { INTEGRATION_SLUGS, type AuthorizedActionContext } from '@nessie/schemas'

import { listStoreApps } from '../src/index.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

/**
 * Apps › Verified by Nessie's store-driven group (`?vouched=true`): every app
 * whose shared trust state is made or reviewed, except built-in rows and the
 * services the Integrations shelf already carries. The exact state is the
 * presenter's, so a row whose legacy trust level says Nessie but whose
 * classification does not is left out.
 */
databaseTest('the vouched read lists made and reviewed apps, never built-in rows or Integrations slugs', async () => {
  const p = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  const run = randomUUID().slice(0, 8)
  const ids = { made: randomUUID(), legacy: randomUUID(), builtin: randomUUID(), plain: randomUUID(),
    noSlug: randomUUID(), integration: randomUUID() }
  const entry = (id: string, label: string, data: Partial<Prisma.McpCatalogEntryCreateManyInput>) => ({
    id, organizationId, createdBy: userId, name: `vouched-${id}`, label, description: 'Fixture app',
    protocol: 'http', authMethod: 'api_key', authConfig: { method: 'api_key' }, visibility: 'public',
    status: 'published', moderationState: 'approved', ...data,
  }) as Prisma.McpCatalogEntryCreateManyInput
  const integrationSlug = 'google-analytics'
  try {
    await p.organization.create({ data: { id: organizationId, name: `vouched-${organizationId}` } })
    await p.user.create({ data: { id: userId, displayName: 'Fixture person', email: `${userId}@test.local` } })
    await p.organizationMember.create({ data: { organizationId, userId, role: 'member' } })
    await p.mcpCatalogEntry.createMany({ data: [
      entry(ids.made, `Made ${run}`, { slug: `made-${run}`, contentOrigin: 'nessie', trustLevel: 'nessie' }),
      entry(ids.legacy, `Legacy ${run}`, { slug: `legacy-${run}`, trustLevel: 'nessie', appSource: 'mcp_registry' }),
      entry(ids.builtin, `Builtin ${run}`, { slug: `builtin-${run}`, contentOrigin: 'nessie', distribution: 'builtin',
        defaultTransportConfig: { transport: 'builtin', integration: 'google-workspace' } }),
      entry(ids.plain, `Plain ${run}`, { slug: `plain-${run}` }),
      entry(ids.noSlug, `No slug ${run}`, { contentOrigin: 'nessie' }),
    ] })
    // The shelf's own slug, made by Nessie: its card is already on the shelf.
    if (!await p.mcpCatalogEntry.findFirst({ where: { slug: integrationSlug } })) {
      await p.mcpCatalogEntry.create({ data: entry(ids.integration, `Integration ${run}`,
        { slug: integrationSlug, contentOrigin: 'nessie' }) })
    }
    const actor = {
      tenant: { organizationId },
      actor: { actorType: 'user', actorId: userId, roles: ['member'] }, actionContext: {},
    } as unknown as AuthorizedActionContext

    const vouched = await listStoreApps(p, actor, { vouched: true })
    const mine = vouched.apps.filter((app) => Object.values(ids).includes(app.id)).map((app) => app.id).sort()
    assert.deepEqual(mine, [ids.made, ids.noSlug].sort())
    for (const app of vouched.apps) {
      assert.notEqual(app.distribution, 'builtin', app.displayName)
      assert.ok(!(INTEGRATION_SLUGS as readonly string[]).includes(app.slug ?? ''), app.displayName)
    }
    // The counts describe that same exact set.
    assert.equal(vouched.categories.reduce((sum, entry) => sum + entry.count, 0), vouched.apps.length)
  } finally {
    await p.mcpCatalogEntry.deleteMany({ where: { id: { in: Object.values(ids) } } })
    await p.organization.deleteMany({ where: { id: organizationId } })
    await p.user.deleteMany({ where: { id: userId } })
    await p.$disconnect()
  }
})
