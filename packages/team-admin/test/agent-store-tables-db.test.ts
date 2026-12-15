import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'

import {
  createListing,
  createMember,
  createOrganization,
  createTeam,
  createVersion,
  dbTest,
  failsOn,
  removeTenants,
} from './agent-store-db-fixture.js'

/**
 * The migration's own guarantees, held by Postgres rather than by any
 * service (docs/plans/2026-10-05-agent-store/05-delivery.md, case 1): one open
 * version per listing, the closed vocabularies, an audience exactly while
 * listed, the trigger-kept search document, and an install's history.
 */

const seed = async (prisma: PrismaClient) => {
  const organization = await createOrganization(prisma, 'tables')
  const team = await createTeam(prisma, organization.id, `Tables ${randomUUID()}`)
  const publisher = await createMember(prisma, organization.id, 'member', [team.id])
  return { organization, publisher, team }
}

dbTest('a listing holds at most one open version; terminal and published ones do not count', async (t) => {
  const prisma = new PrismaClient()
  const { organization, publisher, team } = await seed(prisma)
  t.after(() => removeTenants(prisma, [organization.id], [publisher.id]).then(() => prisma.$disconnect()))
  const listing = await createListing(prisma, { createdByUserId: publisher.id, organizationId: organization.id, teamId: team.id })
  const version = (number: number, status: Parameters<typeof createVersion>[1]['status']) =>
    createVersion(prisma, { createdByUserId: publisher.id, listingId: listing.id, number, status })

  const oneOpen = failsOn('agent_listing_versions_one_open_per_listing_key', ['listing_id'])
  await version(1, 'draft')
  for (const [number, open] of [[2, 'preparing'], [3, 'failed'], [4, 'in_review'], [5, 'changes_requested'], [6, 'draft']] as const) {
    await assert.rejects(version(number, open), oneOpen, `a second open version (${open}) is refused while a draft is open`)
  }
  await version(7, 'published')
  await version(8, 'superseded')
  await version(9, 'rejected')
  await version(10, 'discarded')
  await version(11, 'superseded')

  const other = await createListing(prisma, { createdByUserId: publisher.id, organizationId: organization.id, teamId: team.id })
  await createVersion(prisma, { createdByUserId: publisher.id, listingId: other.id, number: 1, status: 'in_review' })

  await prisma.agentListingVersion.updateMany({ where: { listingId: listing.id, number: 1 }, data: { status: 'discarded' } })
  await version(12, 'preparing')
  await assert.rejects(version(12, 'superseded'),
    failsOn('agent_listing_versions_listing_id_number_key', ['listing_id', 'number']), 'a version number is never reused')
})

dbTest('the closed vocabularies and the listed-audience rule are database facts', async (t) => {
  const prisma = new PrismaClient()
  const { organization, publisher, team } = await seed(prisma)
  t.after(() => removeTenants(prisma, [organization.id], [publisher.id]).then(() => prisma.$disconnect()))
  const base = { createdByUserId: publisher.id, organizationId: organization.id, teamId: team.id }

  await assert.rejects(createListing(prisma, { ...base, category: 'astrology' }), failsOn('agent_listings_category_check'))
  await assert.rejects(createListing(prisma, { ...base, status: 'listed' }), failsOn('agent_listings_audience_listed_check'),
    'a listed listing says how far it reaches')
  for (const status of ['draft', 'withdrawn', 'removed'] as const) {
    await assert.rejects(createListing(prisma, { ...base, audience: 'team', status }),
      failsOn('agent_listings_audience_listed_check'), `a ${status} listing reaches nobody`)
  }
  for (const category of ['sales', 'support', 'marketing', 'engineering', 'operations', 'finance', 'people',
    'research', 'writing', 'personal', 'other']) {
    await createListing(prisma, { ...base, audience: 'organization', category, status: 'listed' })
  }

  const listing = await createListing(prisma, base)
  await assert.rejects(
    createVersion(prisma, { category: 'Sales', createdByUserId: publisher.id, listingId: listing.id, number: 1, status: 'draft' }),
    failsOn('agent_listing_versions_category_check'),
  )
  const version = await createVersion(prisma, { createdByUserId: publisher.id, listingId: listing.id, number: 1, status: 'draft' })
  const item = (data: { documentRole?: string | null; kind: 'document' | 'memory' | 'checklist'; memoryKind?: string | null }) =>
    prisma.agentListingItem.create({
      data: { position: 0, title: 'An item', versionId: version.id, ...data },
    })
  await item({ documentRole: 'procedure', kind: 'document' })
  await item({ kind: 'memory', memoryKind: 'experience' })
  await item({ kind: 'checklist' })
  await assert.rejects(item({ kind: 'document' }), failsOn('agent_listing_items_document_role_check'),
    'a document says what it is')
  await assert.rejects(item({ documentRole: 'contract', kind: 'document' }), failsOn('agent_listing_items_document_role_check'))
  await assert.rejects(item({ documentRole: 'procedure', kind: 'checklist' }), failsOn('agent_listing_items_document_role_check'))
  await assert.rejects(item({ kind: 'memory' }), failsOn('agent_listing_items_memory_kind_check'))
  await assert.rejects(item({ kind: 'memory', memoryKind: 'knowledge' }), failsOn('agent_listing_items_memory_kind_check'),
    'learned facts never travel')
  await assert.rejects(item({ documentRole: 'procedure', kind: 'memory', memoryKind: 'procedure' }),
    failsOn('agent_listing_items_document_role_check'))
})

dbTest('the search document is kept by the trigger: name A, role and summary B, category C, description D', async (t) => {
  const prisma = new PrismaClient()
  const { organization, publisher, team } = await seed(prisma)
  t.after(() => removeTenants(prisma, [organization.id], [publisher.id]).then(() => prisma.$disconnect()))
  const listing = await createListing(prisma, {
    category: 'finance',
    createdByUserId: publisher.id,
    description: 'Keeps a polite ledger of reminders.',
    name: 'Invoice Chaser',
    organizationId: organization.id,
    role: 'Bookkeeper',
    summary: 'Chases unpaid invoices',
    teamId: team.id,
  })
  const vector = async () => (await prisma.$queryRaw<Array<{ v: string }>>`
    SELECT "search_vector"::text AS v FROM "agent_listings" WHERE "id" = ${listing.id}::uuid`)[0]?.v ?? ''
  const before = await vector()
  assert.match(before, /'chaser':2A/)
  assert.match(before, /'invoice':1A/)
  assert.match(before, /'bookkeeper':\d+B/)
  assert.match(before, /'unpaid':\d+B/, 'the summary is prose, stemmed in English and weighted B')
  assert.match(before, /'finance':\d+C/)
  assert.match(before, /'ledger':\d+/)
  assert.doesNotMatch(before, /'ledger':\d+[ABC]/, 'the description is weighted D, which Postgres prints bare')

  await prisma.agentListing.update({ where: { id: listing.id }, data: { description: 'Now about payroll.' } })
  const after = await vector()
  assert.doesNotMatch(after, /'ledger'/)
  assert.match(after, /'payrol':\d+/)

  const [match] = await prisma.$queryRaw<Array<{ found: boolean; close: number }>>`
    SELECT "search_vector" @@ (websearch_to_tsquery('simple', 'invoice') || plainto_tsquery('english', 'invoice')) AS found,
           similarity(lower("name"), 'invoce chasr')::float8 AS close
      FROM "agent_listings" WHERE "id" = ${listing.id}::uuid`
  assert.equal(match?.found, true)
  assert.ok((match?.close ?? 0) > 0.3, 'a misspelt name is still close by trigram')

  const indexes = await prisma.$queryRaw<Array<{ indexname: string }>>`
    SELECT indexname FROM pg_indexes WHERE tablename = 'agent_listings'
      AND indexname IN ('agent_listings_search_vector_idx', 'agent_listings_name_trgm_idx')`
  assert.deepEqual(indexes.map((row) => row.indexname).sort(), ['agent_listings_name_trgm_idx', 'agent_listings_search_vector_idx'])
})

dbTest('an install keeps its listing and version as history, but not against its own organisation', async (t) => {
  const prisma = new PrismaClient()
  const publishing = await seed(prisma)
  const installing = await createOrganization(prisma, 'installing')
  const installingTeam = await createTeam(prisma, installing.id, `Installing ${randomUUID()}`)
  const installer = await createMember(prisma, installing.id, 'member', [installingTeam.id])
  t.after(() => removeTenants(prisma, [installing.id, publishing.organization.id], [installer.id, publishing.publisher.id])
    .then(() => prisma.$disconnect()))
  const { organization, publisher, team } = publishing
  const listingWith = async () => {
    const listing = await createListing(prisma, { createdByUserId: publisher.id, organizationId: organization.id, teamId: team.id })
    const version = await createVersion(prisma, { createdByUserId: publisher.id, listingId: listing.id, number: 1, status: 'published' })
    await prisma.agentListingItem.create({ data: { kind: 'identity', position: 0, title: 'AGENTS.md', versionId: version.id } })
    await prisma.agentListing.update({
      where: { id: listing.id },
      data: { audience: 'global', publishedVersionId: version.id, status: 'listed' },
    })
    return { listing, version }
  }

  const unadded = await listingWith()
  await assert.rejects(prisma.$executeRaw`DELETE FROM "agent_listing_versions" WHERE "id" = ${unadded.version.id}::uuid`,
    failsOn('agent_listings_published_version_id_fkey'), 'a published version is history while its listing points at it')
  await prisma.agentListing.delete({ where: { id: unadded.listing.id } })
  assert.equal(await prisma.agentListingVersion.count({ where: { listingId: unadded.listing.id } }), 0,
    'deleting a listing takes its versions and items with it, the published one included')

  // Another organisation added the listing from a version since superseded.
  const added = await listingWith()
  const older = await createVersion(prisma, {
    createdByUserId: publisher.id, listingId: added.listing.id, number: 2, status: 'superseded',
  })
  await prisma.agentListingInstall.create({
    data: {
      agentId: randomUUID(), installedByUserId: installer.id, listingId: added.listing.id,
      organizationId: installing.id, teamId: installingTeam.id, versionId: older.id,
    },
  })
  const installKeepsIt = (error: unknown): boolean => failsOn('agent_listing_installs_listing_id_fkey')(error)
    || failsOn('agent_listing_installs_version_id_fkey')(error)
  // Raw statements run outside any transaction Prisma would open itself, so
  // the deferred check fires at each statement's own commit.
  await assert.rejects(prisma.$executeRaw`DELETE FROM "agent_listing_versions" WHERE "id" = ${older.id}::uuid`,
    failsOn('agent_listing_installs_version_id_fkey'), 'the version an install came from is history')
  await assert.rejects(prisma.$executeRaw`DELETE FROM "agent_listings" WHERE "id" = ${added.listing.id}::uuid`,
    installKeepsIt, 'another organisation\'s install keeps the listing')
  await assert.rejects(prisma.$executeRaw`DELETE FROM "organizations" WHERE "id" = ${organization.id}::uuid`,
    installKeepsIt, 'and keeps it against its publisher\'s organisation too')
  assert.equal(await prisma.agentListingVersion.count({ where: { listingId: added.listing.id } }), 2)

  const own = await listingWith()
  await prisma.agentListingInstall.create({
    data: {
      agentId: randomUUID(), installedByUserId: publisher.id, listingId: own.listing.id,
      organizationId: organization.id, teamId: team.id, versionId: own.version.id,
    },
  })
  await prisma.agentListingInstall.deleteMany({ where: { listingId: added.listing.id } })
  await prisma.organization.delete({ where: { id: organization.id } })
  assert.equal(await prisma.agentListing.count({ where: { organizationId: organization.id } }), 0,
    'an organisation that added its own listing is deleted with both, whichever cascade Postgres fires first')
  assert.equal(await prisma.agentListingInstall.count({ where: { listingId: own.listing.id } }), 0)
})
