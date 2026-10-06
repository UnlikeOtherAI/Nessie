import assert from 'node:assert/strict'

import type { PrismaClient } from '@prisma/client'
import { visibleUserAlertWhere } from '@nessie/db'

import {
  AgentStoreError,
  decideSubmission,
  getSubmission,
  listSubmissions,
  patchItem,
  publishOrSubmitVersion,
  readSubmissionItem,
  removeListing,
} from '../src/index.js'
import {
  agentStoreTestDeps,
  createCoreItems,
  createListing,
  createMember,
  createPreparedItem,
  createPreparedVersion,
  dbTest,
  withPublisher,
  type PublisherSeed,
} from './agent-store-db-fixture.js'

/**
 * The super-admin review (docs/plans/2026-10-05-agent-store/05-delivery.md,
 * rows 16 and 17): a submission without its originals, one decision under the
 * lock, alerts both ways, and a removal after which every version waits.
 */

const ORIGINAL = 'Ask Jana Novak at Acme before refunding.'

const refused = (code: string) => (error: unknown) => error instanceof AgentStoreError && error.code === code

/** A super-admin who belongs to the other organisation: review is no team's content. */
const seedReviewer = async (prisma: PrismaClient, seed: PublisherSeed) => {
  const reviewer = await createMember(prisma, seed.otherOrganization.id, 'member', [seed.otherTeam.id])
  await prisma.user.update({ data: { superAdmin: true }, where: { id: reviewer.id } })
  seed.users.push(reviewer.id)
  return { reviewer, asReviewer: seed.actor(reviewer.id, 'member', seed.otherTeam.id, seed.otherOrganization.id) }
}

const seedVersion = async (prisma: PrismaClient, seed: PublisherSeed, listingId: string, number: number, audience: 'team' | 'global') => {
  const version = await createPreparedVersion(prisma, {
    audience, createdByUserId: seed.admin.id, listingId, number, selection: { documentIds: [] }, status: 'draft',
  })
  await createCoreItems(prisma, version.id, { sourceText: true })
  const item = await createPreparedItem(prisma, {
    kind: 'memory', position: 3, sourceText: ORIGINAL, text: 'Ask the account manager before refunding.', versionId: version.id,
  })
  return { item, version }
}

const agentStoreAlerts = (prisma: PrismaClient, where: { organizationId: string; teamId?: string; userId: string }) =>
  prisma.userAlert.findMany({
    select: { eventKey: true },
    where: { AND: [visibleUserAlertWhere(where), { kind: 'agent_store' }] },
  })

dbTest('a submission keeps no original, waits for a super-admin, and is decided once', async () => {
  await withPublisher('review', async (prisma, seed) => {
    const { cleanup, deps } = agentStoreTestDeps(prisma)
    try {
      const { asReviewer, reviewer } = await seedReviewer(prisma, seed)
      const asAdmin = seed.actor(seed.admin.id, 'admin', seed.teamA.id)
      const listing = await createListing(prisma, {
        createdByUserId: seed.admin.id, organizationId: seed.organization.id, sourceAgentId: seed.agents.steward.id,
        teamId: seed.teamA.id,
      })
      const { item, version } = await seedVersion(prisma, seed, listing.id, 1, 'global')

      const sent = await publishOrSubmitVersion(prisma, deps, asAdmin, version.id)
      assert.equal(sent.status, 'in_review', 'Public waits for a super-admin')
      const items = await prisma.agentListingItem.findMany({ where: { versionId: version.id } })
      assert.deepEqual(items.map((row) => row.sourceText), items.map(() => null), 'submitting clears the originals too')
      assert.deepEqual(await agentStoreAlerts(prisma, {
        organizationId: seed.otherOrganization.id, teamId: seed.otherTeam.id, userId: reviewer.id,
      }), [{ eventKey: `agent-store:submitted:${version.id}` }], 'every super-admin is told, in their own organisation')

      const queue = await listSubmissions(prisma, asReviewer, 'waiting')
      assert.ok(queue.submissions.some((row) => row.versionId === version.id))
      const submission = await getSubmission(prisma, deps, asReviewer, version.id)
      const text = await readSubmissionItem(prisma, asReviewer, version.id, item.id)
      for (const read of [queue, submission, text]) {
        assert.equal(JSON.stringify(read).includes('Jana Novak'), false, 'a reviewer reads no original')
      }
      assert.equal(submission.organizationName, seed.organization.name, 'and is told who sent it')

      await assert.rejects(decideSubmission(prisma, asAdmin, version.id, { decision: 'approve', note: null }),
        refused('AGENT_STORE_REVIEWER_REQUIRED'), 'an organisation admin is not a reviewer')
      await decideSubmission(prisma, asReviewer, version.id, { decision: 'request_changes', note: 'Name the policy.' })
      assert.equal((await prisma.agentListingVersion.findUniqueOrThrow({ where: { id: version.id } })).status, 'changes_requested')
      assert.deepEqual(await agentStoreAlerts(prisma, {
        organizationId: seed.otherOrganization.id, teamId: seed.otherTeam.id, userId: reviewer.id,
      }), [], 'a decided submission leaves every reviewer’s bell')
      assert.deepEqual(await agentStoreAlerts(prisma, {
        organizationId: seed.organization.id, teamId: seed.teamA.id, userId: seed.admin.id,
      }), [{ eventKey: `agent-store:${version.id}:changes_requested` }], 'the people behind it are told, in its team')
      assert.deepEqual(await agentStoreAlerts(prisma, {
        organizationId: seed.organization.id, teamId: seed.teamB.id, userId: seed.admin.id,
      }), [], 'and only there')

      await patchItem(prisma, deps, asAdmin, version.id, item.id, { preparedText: 'Ask the policy owner before refunding.' })
      await prisma.agentListingItem.update({ data: { state: 'checked' }, where: { id: item.id } })
      assert.equal((await publishOrSubmitVersion(prisma, deps, asAdmin, version.id)).status, 'in_review')
      await decideSubmission(prisma, asReviewer, version.id, { decision: 'approve', note: null })
      const listed = await prisma.agentListing.findUniqueOrThrow({ where: { id: listing.id } })
      assert.deepEqual([listed.status, listed.audience, listed.publishedVersionId], ['listed', 'global', version.id])
      await assert.rejects(decideSubmission(prisma, asReviewer, version.id, { decision: 'reject', note: 'Too late.' }),
        refused('AGENT_STORE_ALREADY_DECIDED'), 'a second decision')

      const next = await seedVersion(prisma, seed, listing.id, 2, 'global')
      await publishOrSubmitVersion(prisma, deps, asAdmin, next.version.id)
      await decideSubmission(prisma, asReviewer, next.version.id, { decision: 'reject', note: 'Not a store agent.' })
      await assert.rejects(patchItem(prisma, deps, asAdmin, next.version.id, next.item.id, { included: false }),
        refused('AGENT_STORE_VERSION_NOT_EDITABLE'), 'a rejection is terminal')
    } finally {
      await cleanup()
    }
  })
})

dbTest('a removal takes the listing down with its reason, tells its people, and every later version waits', async () => {
  await withPublisher('remove', async (prisma, seed) => {
    const { cleanup, deps } = agentStoreTestDeps(prisma)
    try {
      const { asReviewer } = await seedReviewer(prisma, seed)
      const asOwner = seed.actor(seed.owner.id, 'member', seed.teamA.id)
      const listing = await createListing(prisma, {
        createdByUserId: seed.owner.id, organizationId: seed.organization.id, sourceAgentId: seed.agents.steward.id,
        teamId: seed.teamA.id,
      })
      const published = await createPreparedVersion(prisma, {
        audience: 'global', createdByUserId: seed.owner.id, listingId: listing.id, number: 1, status: 'published',
      })
      await prisma.agentListing.update({
        data: { audience: 'global', publishedVersionId: published.id, status: 'listed' }, where: { id: listing.id },
      })
      await assert.rejects(removeListing(prisma, seed.actor(seed.admin.id, 'admin', seed.teamA.id), listing.slug, 'No.'),
        refused('AGENT_STORE_REVIEWER_REQUIRED'))

      await removeListing(prisma, asReviewer, listing.slug, 'It sends customer data outside the company.')
      const removed = await prisma.agentListing.findUniqueOrThrow({ where: { id: listing.id } })
      assert.deepEqual([removed.status, removed.audience, removed.requiresReview, removed.removalReason],
        ['removed', null, true, 'It sends customer data outside the company.'])
      assert.deepEqual(await agentStoreAlerts(prisma, {
        organizationId: seed.organization.id, teamId: seed.teamA.id, userId: seed.owner.id,
      }), [{ eventKey: `agent-store:${published.id}:removed` }])

      const { version } = await seedVersion(prisma, seed, listing.id, 2, 'team')
      assert.equal((await publishOrSubmitVersion(prisma, deps, asOwner, version.id)).status, 'in_review',
        'after a removal a team version waits for a super-admin too')
    } finally {
      await cleanup()
    }
  })
})
