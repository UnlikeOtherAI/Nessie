import assert from 'node:assert/strict'

import type { Prisma, PrismaClient } from '@prisma/client'

import {
  AgentStoreError,
  agentStoreFindingId,
  decideFinding,
  getVersionDetail,
  patchItem,
  preparedTextDigest,
  publishOrSubmitVersion,
} from '../src/index.js'
import {
  agentStoreTestDeps,
  createCoreItems,
  createListing,
  createPreparedItem,
  createPreparedVersion,
  dbTest,
  failsOn,
  withPublisher,
  type PublisherSeed,
} from './agent-store-db-fixture.js'

/**
 * The gate and publishing (docs/plans/2026-10-05-agent-store/05-delivery.md,
 * rows 14 and 15): computed in the service from the items' current text, and
 * a publish that clears every original in the same transaction.
 */

const blockedBy = (blocker: string) => (error: unknown) =>
  error instanceof AgentStoreError && error.code === 'AGENT_STORE_GATE_NOT_PASSED'
  && ((error.details as { gate?: { blockers?: string[] } }).gate?.blockers ?? []).includes(blocker)

/** The steward's listing with a draft of its own: the core items and whatever a case adds. */
const seedDraft = async (prisma: PrismaClient, seed: PublisherSeed, number = 1) => {
  const listing = await createListing(prisma, {
    createdByUserId: seed.owner.id, organizationId: seed.organization.id, sourceAgentId: seed.agents.steward.id,
    teamId: seed.teamA.id,
  })
  const version = await createPreparedVersion(prisma, {
    createdByUserId: seed.owner.id, listingId: listing.id, number, selection: { documentIds: [] }, status: 'draft',
  })
  await createCoreItems(prisma, version.id, { sourceText: true })
  return { listing, version }
}

const LINK_TEXT = 'Refunds are explained at https://acme.example/refunds.'
const NAME_TEXT = 'Ask Jana Novak before refunding.'

dbTest('the gate refuses what must be fixed, what is undecided, what is unchecked — and only for included items', async () => {
  await withPublisher('gate', async (prisma, seed) => {
    const { cleanup, deps } = agentStoreTestDeps(prisma)
    try {
      const asOwner = seed.actor(seed.owner.id, 'member', seed.teamA.id)
      const { version } = await seedDraft(prisma, seed)
      const linked = await createPreparedItem(prisma, {
        findings: [{ detector: 'link.external', end: 53, start: 25 }], kind: 'document', position: 3, sourceText: LINK_TEXT,
        text: LINK_TEXT, versionId: version.id,
      })
      const named = await createPreparedItem(prisma, {
        findings: [{ detector: 'private.identifier', end: 14, match: 'Jana Novak', start: 4 }], kind: 'memory', position: 4,
        sourceText: NAME_TEXT, text: NAME_TEXT, versionId: version.id,
      })
      const publish = () => publishOrSubmitVersion(prisma, deps, asOwner, version.id)

      await assert.rejects(publish(), blockedBy('findings_to_fix'), 'a link must be fixed at every audience')
      await patchItem(prisma, deps, asOwner, version.id, linked.id, { included: false })
      await assert.rejects(publish(), blockedBy('findings_to_decide'), 'an excluded item’s findings no longer count')

      const detail = await getVersionDetail(prisma, deps, asOwner, version.id)
      const finding = detail.items.find((item) => item.id === named.id)?.findings[0]
      assert.equal(finding?.requirement, 'decide', 'inside a team an exact name is the publisher’s decision')
      const kept = await decideFinding(prisma, deps, asOwner, version.id, finding?.id ?? '', { keep: true })
      assert.equal(kept.gate.ready, true)
      assert.equal(kept.items.find((item) => item.id === named.id)?.findings[0]?.decision?.byViewer, true)

      // An edit voids the decision: the text it was about is gone.
      const edited = 'Ask the account manager before refunding.'
      const afterEdit = await patchItem(prisma, deps, asOwner, version.id, named.id, { preparedText: edited })
      assert.equal(afterEdit.items.find((item) => item.id === named.id)?.state, 'checking')
      await assert.rejects(publish(), blockedBy('unchecked_items'), 'an item being checked is unchecked')
      // The checks land on the new text and still find the name (here: by hand, as the job would).
      await prisma.agentListingItem.update({ data: { state: 'checked' }, where: { id: named.id } })
      const digest = preparedTextDigest(edited)
      await prisma.agentListingItem.update({
        data: {
          findings: [{
            detector: 'private.identifier', end: 23, line: 1, match: 'account manager', rationale: null, start: 8,
            id: agentStoreFindingId({ detector: 'private.identifier', end: 23, itemId: named.id, preparedDigest: digest, start: 8 }),
          }],
        },
        where: { id: named.id },
      })
      await assert.rejects(publish(), blockedBy('findings_to_decide'), 'a decision about the earlier text does not count')

      await prisma.agentListingItem.update({ data: { state: 'unprepared' }, where: { id: named.id } })
      await assert.rejects(publish(), blockedBy('unchecked_items'), 'an item the model could not finish is unchecked')
    } finally {
      await cleanup()
    }
  })
})

dbTest('publishing clears every original in the same transaction, supersedes the last version and freezes this one', async () => {
  await withPublisher('publish-clear', async (prisma, seed) => {
    const { cleanup, deps } = agentStoreTestDeps(prisma)
    try {
      const asOwner = seed.actor(seed.owner.id, 'member', seed.teamA.id)
      const { listing, version } = await seedDraft(prisma, seed, 2)
      const previous = await createPreparedVersion(prisma, {
        createdByUserId: seed.owner.id, listingId: listing.id, number: 1, status: 'published',
      })
      await prisma.agentListing.update({
        data: { audience: 'team', publishedVersionId: previous.id, status: 'listed' }, where: { id: listing.id },
      })
      const left = await createPreparedItem(prisma, {
        included: false, kind: 'document', position: 3, sourceText: 'Left out.', text: 'Left out.', versionId: version.id,
      })
      const kept = await createPreparedItem(prisma, {
        kind: 'document', position: 4, sourceText: 'Acme refund steps.', text: 'Refund steps.', versionId: version.id,
      })

      const outcome = await publishOrSubmitVersion(prisma, deps, asOwner, version.id)
      assert.equal(outcome.status, 'published')
      const audit = await prisma.auditLog.findMany({
        where: { action: 'agent_listing.published', organizationId: seed.organization.id, resourceId: listing.id },
      })
      assert.equal(audit.length, 1, 'the service writes the audit without an HTTP route')
      assert.equal(audit[0]?.actorId, seed.owner.id)
      assert.equal(audit[0]?.teamId, seed.teamA.id)
      const items = await prisma.agentListingItem.findMany({ where: { versionId: version.id } })
      assert.equal(items.some((item) => item.id === left.id), false, 'an excluded item is deleted')
      assert.ok(items.some((item) => item.id === kept.id))
      assert.deepEqual(items.map((item) => [item.sourceText, item.sourceRef]), items.map(() => [null, null]),
        'no original and no source reference survives the publish')
      const published = await prisma.agentListingVersion.findUniqueOrThrow({ where: { id: version.id } })
      assert.equal(published.status, 'published')
      assert.equal(published.selection, null, 'nor do the ticks')
      assert.match(published.gateDigest ?? '', /^[0-9a-f]{64}$/)
      assert.equal((await prisma.agentListingVersion.findUniqueOrThrow({ where: { id: previous.id } })).status, 'superseded')
      const after = await prisma.agentListing.findUniqueOrThrow({ where: { id: listing.id } })
      assert.deepEqual([after.status, after.audience, after.publishedVersionId], ['listed', 'team', version.id])

      await assert.rejects(patchItem(prisma, deps, asOwner, version.id, kept.id, { preparedText: 'Changed.' }),
        (error: unknown) => error instanceof AgentStoreError && error.code === 'AGENT_STORE_VERSION_NOT_EDITABLE',
        'a published version’s items never change')
    } finally {
      await cleanup()
    }
  })
})

dbTest('an audit failure rolls back publication and keeps the source available to its manager', async () => {
  await withPublisher('publish-audit-rollback', async (prisma, seed) => {
    const { cleanup, deps } = agentStoreTestDeps(prisma)
    try {
      const { listing, version } = await seedDraft(prisma, seed)
      const item = await createPreparedItem(prisma, {
        kind: 'document', position: 3, sourceText: 'Original private source.', text: 'Prepared text.', versionId: version.id,
      })
      const failedAudit = new Proxy(prisma, {
        get(target, property) {
          if (property !== '$transaction') return Reflect.get(target, property)
          return (run: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
            target.$transaction((tx) => run(new Proxy(tx, {
              get(transaction, key) {
                if (key !== 'auditLog') return Reflect.get(transaction, key)
                return new Proxy(transaction.auditLog, {
                  get(log, operation) {
                    if (operation === 'create') return () => { throw new Error('audit unavailable') }
                    return Reflect.get(log, operation)
                  },
                })
              },
            })))
        },
      })
      await assert.rejects(
        publishOrSubmitVersion(failedAudit, deps, seed.actor(seed.owner.id, 'member', seed.teamA.id), version.id),
        /audit unavailable/,
      )
      assert.equal((await prisma.agentListingVersion.findUniqueOrThrow({ where: { id: version.id } })).status, 'draft')
      assert.equal((await prisma.agentListing.findUniqueOrThrow({ where: { id: listing.id } })).publishedVersionId, null)
      assert.equal((await prisma.agentListingItem.findUniqueOrThrow({ where: { id: item.id } })).sourceText,
        'Original private source.')
    } finally {
      await cleanup()
    }
  })
})

dbTest('the database refuses a second published version of one listing', async () => {
  await withPublisher('one-published', async (prisma, seed) => {
    const listing = await createListing(prisma, {
      createdByUserId: seed.owner.id, organizationId: seed.organization.id, teamId: seed.teamA.id,
    })
    await createPreparedVersion(prisma, { createdByUserId: seed.owner.id, listingId: listing.id, number: 1, status: 'published' })
    const second = await createPreparedVersion(prisma, {
      createdByUserId: seed.owner.id, listingId: listing.id, number: 2, status: 'superseded',
    })
    await assert.rejects(
      prisma.agentListingVersion.update({ data: { status: 'published' }, where: { id: second.id } }),
      failsOn('agent_listing_versions_one_published_per_listing_key', ['listing_id']),
    )
  })
})
