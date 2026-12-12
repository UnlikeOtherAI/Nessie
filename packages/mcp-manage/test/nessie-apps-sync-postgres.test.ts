import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { NessieAppEntrySchema, type NessieAppEntry, type NessieAppManifest } from '@nessie/nessie-apps'
import { loadNessieAppManifest } from '@nessie/nessie-apps/load'
import { appTrustState, type AuthorizedActionContext } from '@nessie/schemas'

import { getStoreApp, listStoreApps, syncNessieApps } from '../src/index.js'

/**
 * The deploy-time sync of Nessie's apps against Postgres, and the store reads
 * over its rows. Every run syncs the whole shipped manifest plus this test's
 * own entries, so Nessie's real rows are never retired by it; the database
 * must still be a dedicated test one, because the sync writes instance-wide
 * rows. The four guarantees, each its own test: only changed entries are
 * written, two concurrent runs write once, a removed entry is retired rather
 * than deleted, and a public duplicate of a Nessie connector is not listed.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const SHIPPED = loadNessieAppManifest()
const CONTEXT = { deepCrmMcpUrl: 'https://api.deepcrm.live/mcp' }
const run = randomUUID().slice(0, 8)

const assertDedicatedDatabase = (): void => {
  const database = new URL(process.env.DATABASE_URL!)
  assert.ok(process.env.CI || /catalog|test|ci/.test(database.pathname), 'Use a dedicated test database')
}

/** One of this run's own connectors, from a shipped file with its identity and endpoint replaced. */
const fixtureConnector = (name: string, overrides: { description?: string; url?: string } = {}): NessieAppEntry => {
  const exa = SHIPPED.entries.find((entry) => entry.slug === 'exa')
  assert.ok(exa?.kind === 'connector')
  const slug = `fixture-${run}-${name}`
  return NessieAppEntrySchema.parse({
    ...exa, catalogId: randomUUID(), slug, name: `nessie-${slug}`,
    metadata: { ...exa.metadata, displayName: `Fixture ${run} ${name}`,
      description: overrides.description ?? `Fixture connector ${name} for the sync test.` },
    remotes: [{ ...exa.remotes[0], url: overrides.url ?? `https://mcp-${run}-${name}.example.com/mcp` }],
    listing: { ...exa.listing, aliases: [`fixture-${run}`] },
  })
}

const manifestWith = (...extra: NessieAppEntry[]): NessieAppManifest => ({ entries: [...SHIPPED.entries, ...extra] })

const withPrisma = async (body: (prisma: PrismaClient, cleanup: string[]) => Promise<void>): Promise<void> => {
  assertDedicatedDatabase()
  const prisma = new PrismaClient()
  const cleanup: string[] = []
  try {
    await body(prisma, cleanup)
  } finally {
    await prisma.mcpCatalogEntry.deleteMany({ where: { id: { in: cleanup } } })
    await prisma.$disconnect()
  }
}

/** A member of a fresh organisation and team, the way the store reads for a person. */
const member = async (prisma: PrismaClient) => {
  const organizationId = randomUUID()
  const userId = randomUUID()
  await prisma.organization.create({ data: { id: organizationId, name: `nessie-apps-${organizationId}` } })
  await prisma.user.create({ data: { id: userId, displayName: 'Fixture person', email: `${userId}@test.local` } })
  await prisma.organizationMember.create({ data: { organizationId, userId, role: 'member' } })
  const project = await prisma.project.create({ data: { organizationId, name: 'Nessie apps' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Nessie apps' } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId } })
  const actor = {
    tenant: { organizationId, teamId: team.id, projectId: project.id },
    actor: { actorType: 'user', actorId: userId, roles: ['member'] }, actionContext: {},
  } as unknown as AuthorizedActionContext
  const connect = (catalogEntryId: string) => prisma.mcpServerInstance.create({ data: {
    catalogEntryId, organizationId, scopeType: 'user', scopeId: userId, installedBy: userId, lifecycleState: 'active',
  } })
  const remove = async () => {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: userId } })
  }
  return { actor, connect, remove }
}

databaseTest('a second sync writes nothing, and a changed entry is the only row written', async () => {
  await withPrisma(async (prisma, cleanup) => {
    const first = fixtureConnector('changes')
    cleanup.push(first.catalogId)
    await syncNessieApps(prisma, manifestWith(first), CONTEXT)

    const again = await syncNessieApps(prisma, manifestWith(first), CONTEXT)
    assert.deepEqual([again.created, again.updated, again.retired], [[], [], []])
    assert.equal(again.unchanged, SHIPPED.entries.length + 1 - again.missing.length)

    const before = await prisma.mcpCatalogEntry.findUniqueOrThrow({ where: { id: first.catalogId } })
    const changed = { ...first, metadata: { ...first.metadata, description: 'A changed description.' } } as NessieAppEntry
    const third = await syncNessieApps(prisma, manifestWith(changed), CONTEXT)
    assert.deepEqual(third.updated, [first.slug])
    assert.deepEqual(third.created, [])
    const after = await prisma.mcpCatalogEntry.findUniqueOrThrow({ where: { id: first.catalogId } })
    assert.equal(after.shortDescription, 'A changed description.')
    assert.notEqual(after.nessieAppHash, before.nessieAppHash)
  })
})

databaseTest('a remote Stripe account keeps its identity and requires a restricted key after the native upgrade', async () => {
  await withPrisma(async (prisma, cleanup) => {
    const stripe = SHIPPED.entries.find(entry => entry.slug === 'stripe')
    assert.ok(stripe?.kind === 'first_party')
    const previous = fixtureConnector('stripe-upgrade')
    assert.ok(previous.kind === 'connector')
    const remote = { ...previous, remotes: previous.remotes.map(remote => ({
      ...remote, auth: { ...remote.auth, method: 'oauth2' as const },
    })) }
    const native = { ...stripe, catalogId: previous.catalogId, slug: previous.slug,
      listing: { ...stripe.listing, name: previous.name } }
    cleanup.push(previous.catalogId)
    const person = await member(prisma)
    try {
      await syncNessieApps(prisma, manifestWith(remote), CONTEXT)
      const instance = await person.connect(previous.catalogId)
      const oldTool = await prisma.toolRegistryEntry.create({ data: {
        scopeKey: instance.id, organizationId: instance.organizationId, mcpInstanceId: instance.id,
        toolId: 'fixture-old-stripe', label: 'Old Stripe tool', description: 'Read a customer.',
        overview: 'Read a customer.', handlerKind: 'mcp', source: 'mcp_remote',
      } })
      await prisma.mcpServerCredentialOverride.create({ data: {
        instanceId: instance.id, principalId: instance.scopeId, principalType: 'user', credentialRef: 'secret_fixture_old',
      } })
      const synced = await syncNessieApps(prisma, manifestWith(native), CONTEXT)
      assert.deepEqual(synced.updated, [native.slug])
      const account = await prisma.mcpServerInstance.findUniqueOrThrow({ where: { id: instance.id },
        include: { catalogEntry: true, credentialOverrides: true } })
      assert.equal(account.catalogEntryId, previous.catalogId)
      assert.equal(account.catalogEntry.slug, previous.slug)
      assert.equal(account.catalogEntry.authMethod, 'api_key')
      assert.equal(account.lifecycleState, 'error')
      assert.equal(account.credentialRef, null)
      assert.deepEqual(account.credentialOverrides, [])
      const row = await prisma.toolRegistryEntry.findUniqueOrThrow({ where: { id: oldTool.id } })
      assert.equal(row.enabled, false)
      assert.equal(row.status, 'pending_review')
      await prisma.mcpServerInstance.update({ where: { id: instance.id }, data: { lifecycleState: 'active' } })
      await syncNessieApps(prisma, manifestWith(native), CONTEXT)
      assert.equal((await prisma.mcpServerInstance.findUniqueOrThrow({ where: { id: instance.id } })).lifecycleState, 'active')
    } finally { await person.remove() }
  })
})

databaseTest('two syncs at once write the new row once, and neither fails', async () => {
  await withPrisma(async (prisma, cleanup) => {
    const added = fixtureConnector('concurrent')
    cleanup.push(added.catalogId)
    const manifest = manifestWith(added)
    const results = await Promise.all([
      syncNessieApps(prisma, manifest, CONTEXT), syncNessieApps(prisma, manifest, CONTEXT),
    ])
    assert.deepEqual(results.flatMap((result) => result.created.filter((slug) => slug === added.slug)), [added.slug])
    // Whichever ran second found the row the first wrote and left it alone.
    assert.ok(results.some((result) => result.created.length === 0 && result.updated.length === 0))
    assert.equal(await prisma.mcpCatalogEntry.count({ where: { id: added.catalogId } }), 1)
  })
})

databaseTest('an entry removed from the manifest is retired: hidden and unpublished, its row and connection kept', async () => {
  await withPrisma(async (prisma, cleanup) => {
    const removed = fixtureConnector('removed')
    cleanup.push(removed.catalogId)
    const person = await member(prisma)
    try {
      await syncNessieApps(prisma, manifestWith(removed), CONTEXT)
      const connection = await person.connect(removed.catalogId)

      const result = await syncNessieApps(prisma, manifestWith(), CONTEXT)
      assert.deepEqual(result.retired, [removed.slug])
      const row = await prisma.mcpCatalogEntry.findUnique({ where: { id: removed.catalogId } })
      assert.ok(row, 'the row is kept')
      assert.deepEqual([row.status, row.moderationState, row.nessieAppKind], ['deprecated', 'hidden', 'connector'])
      assert.ok(row.nessieAppRetiredAt)
      assert.equal((await prisma.mcpServerInstance.findUnique({ where: { id: connection.id } }))?.catalogEntryId,
        removed.catalogId)
      const listed = await listStoreApps(prisma, person.actor, { query: removed.metadata.displayName })
      assert.equal(listed.apps.some((app) => app.id === removed.catalogId), false)

      // Put back, it is listed again on the same row.
      const back = await syncNessieApps(prisma, manifestWith(removed), CONTEXT)
      assert.deepEqual(back.updated, [removed.slug])
      const revived = await prisma.mcpCatalogEntry.findUniqueOrThrow({ where: { id: removed.catalogId } })
      assert.deepEqual([revived.status, revived.moderationState, revived.nessieAppRetiredAt],
        ['published', 'approved', null])
    } finally { await person.remove() }
  })
})

databaseTest('a public row at a Nessie connector\'s endpoint is left out of listing and search, never out of reach', async () => {
  await withPrisma(async (prisma, cleanup) => {
    const nessie = fixtureConnector('shadowed')
    const duplicateId = randomUUID()
    cleanup.push(nessie.catalogId, duplicateId)
    const person = await member(prisma)
    try {
      await syncNessieApps(prisma, manifestWith(nessie), CONTEXT)
      // The same endpoint, spelled differently: upper-case host and a trailing slash.
      await prisma.mcpCatalogEntry.create({ data: {
        id: duplicateId, name: `catalog-${duplicateId}`, slug: `duplicate-${duplicateId}`, organizationId: null,
        createdBy: '00000000-0000-0000-0000-000000000000', label: `Fixture ${run} shadowed`,
        description: 'The same service from the public catalogue.', protocol: 'http', authMethod: 'oauth2',
        authConfig: { method: 'oauth2' }, visibility: 'public', status: 'published', moderationState: 'curated',
        appSource: 'nessie_catalog', trustLevel: 'community', ownedCatalogId: `test:${duplicateId}`,
        defaultTransportConfig: { transport: 'http', url: `HTTPS://MCP-${run}-SHADOWED.EXAMPLE.COM/mcp/` },
      } })
      const stored = await prisma.mcpCatalogEntry.findUniqueOrThrow({ where: { id: duplicateId } })
      assert.equal(stored.endpointKey, `https://mcp-${run}-shadowed.example.com/mcp`)

      const searched = await listStoreApps(prisma, person.actor, { query: `Fixture ${run} shadowed` })
      const ids = searched.apps.map((app) => app.id)
      assert.ok(ids.includes(nessie.catalogId), 'Nessie\'s row is offered')
      assert.equal(ids.includes(duplicateId), false, 'the duplicate is not')

      // A direct read still finds it, and a person connected to it still sees it under Installed.
      assert.equal((await getStoreApp(prisma, person.actor, duplicateId))?.id, duplicateId)
      await person.connect(duplicateId)
      const installed = await listStoreApps(prisma, person.actor, { installed: true })
      assert.ok(installed.apps.some((app) => app.id === duplicateId))
    } finally { await person.remove() }
  })
})

databaseTest('Verified by Nessie pages and searches every Nessie app, each reading as made or reviewed', async () => {
  await withPrisma(async (prisma) => {
    const person = await member(prisma)
    try {
      const synced = await syncNessieApps(prisma, manifestWith(), CONTEXT)
      const first = await listStoreApps(prisma, person.actor, { vouched: true, limit: 40 })
      const total = first.categories.reduce((sum, entry) => sum + entry.count, 0)
      assert.ok(total >= SHIPPED.entries.length - synced.missing.length)
      const seen = [...first.apps]
      while (seen.length < total) {
        const page = await listStoreApps(prisma, person.actor, { vouched: true, limit: 40, offset: seen.length })
        assert.ok(page.apps.length > 0)
        seen.push(...page.apps)
      }
      assert.equal(new Set(seen.map((app) => app.id)).size, seen.length, 'no app repeats across pages')
      for (const app of seen) {
        assert.ok(app.nessieApp, app.displayName)
        assert.equal(appTrustState(app), app.nessieApp === 'connector' ? 'reviewed' : 'made', app.displayName)
      }
      const notion = await listStoreApps(prisma, person.actor, { vouched: true, query: 'Notion' })
      assert.ok(notion.apps.some((app) => app.slug === 'notion' || app.displayName === 'Notion'))
      assert.ok(notion.apps.every((app) => app.nessieApp))
    } finally { await person.remove() }
  })
})

databaseTest('a synced Google product reads not available yet until the operator approves its permissions', async () => {
  await withPrisma(async (prisma) => {
    const person = await member(prisma)
    const configured = process.env.NESSIE_GOOGLE_APPROVED_CAPABILITIES
    const idOf = (slug: string) => SHIPPED.entries.find((entry) => entry.slug === slug)!.catalogId
    try {
      await syncNessieApps(prisma, manifestWith(), CONTEXT)
      const drive = await prisma.mcpCatalogEntry.findUniqueOrThrow({ where: { id: idOf('google-drive') } })
      assert.deepEqual(drive.defaultTransportConfig,
        { transport: 'builtin', integration: 'google-workspace', googleCapabilities: ['drive.read'] })
      const flags = async () => {
        const listed = await listStoreApps(prisma, person.actor, { query: 'Google Drive' })
        return {
          drive: (await getStoreApp(prisma, person.actor, idOf('google-drive')))?.operatorNotEnabled,
          gmail: (await getStoreApp(prisma, person.actor, idOf('gmail')))?.operatorNotEnabled,
          listed: listed.apps.find((app) => app.id === idOf('google-drive'))?.operatorNotEnabled,
        }
      }
      // The row's copy never changes; the setting is read on each request.
      delete process.env.NESSIE_GOOGLE_APPROVED_CAPABILITIES
      assert.deepEqual(await flags(), { drive: true, gmail: undefined, listed: true })
      process.env.NESSIE_GOOGLE_APPROVED_CAPABILITIES = 'gmail.read,drive.read'
      assert.deepEqual(await flags(), { drive: undefined, gmail: undefined, listed: undefined })
    } finally {
      if (configured === undefined) delete process.env.NESSIE_GOOGLE_APPROVED_CAPABILITIES
      else process.env.NESSIE_GOOGLE_APPROVED_CAPABILITIES = configured
      await person.remove()
    }
  })
})

databaseTest('a row the public catalogue owns under a manifest id is left to it and reported, never written', async () => {
  await withPrisma(async (prisma, cleanup) => {
    const adopted = fixtureConnector('adopted')
    cleanup.push(adopted.catalogId)
    await prisma.mcpCatalogEntry.create({ data: {
      id: adopted.catalogId, name: `catalog-${adopted.catalogId}`, organizationId: null,
      createdBy: '00000000-0000-0000-0000-000000000000', label: 'Adopted', description: 'Adopted by the feed.',
      protocol: 'http', authMethod: 'none', authConfig: { method: 'none' }, visibility: 'public', status: 'published',
      moderationState: 'curated', appSource: 'nessie_catalog', ownedCatalogId: `test:${adopted.catalogId}`,
      defaultTransportConfig: { transport: 'http', url: `https://mcp-${run}-adopted.example.com/mcp` },
    } })
    const result = await syncNessieApps(prisma, manifestWith(adopted), CONTEXT)
    assert.deepEqual(result.heldByCatalogue, [adopted.slug])
    assert.equal(result.updated.includes(adopted.slug), false)
    const row = await prisma.mcpCatalogEntry.findUniqueOrThrow({ where: { id: adopted.catalogId } })
    assert.deepEqual([row.ownedCatalogId, row.appSource, row.nessieAppKind, row.label],
      [`test:${adopted.catalogId}`, 'nessie_catalog', null, 'Adopted'])
  })
})
