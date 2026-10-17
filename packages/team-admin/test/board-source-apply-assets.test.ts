import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { PrismaClient } from '@prisma/client'
import { type AssetStream, SourceHttpError, streamFromSourceResponse } from '@nessie/board-sources'

import { applyInboundItem } from '../src/board-source-apply.js'
import { applyInboundAssets, applyInboundComments, fetchPendingAssets } from '../src/board-source-apply-activity.js'
import { activityContext, applyContext, cleanup, comment, item, runDatabaseTest, seed, standInFileService, connection, CLIP, MIB, SHOT } from './board-source-apply-activity-fixture.js'
runDatabaseTest('a pending image is stored and its URL rewritten in the description and a comment', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    await applyInboundItem(prisma, applyContext(seeded), item())
    const source = activityContext(seeded)
    await applyInboundComments(prisma, source, [comment({ body: `See ![](${SHOT}) and ![](${CLIP})` })])
    await applyInboundAssets(prisma, source, [
      { issueExternalId: 'issue-1', url: SHOT, title: null, kind: 'file', inline: true, createdAt: '2026-09-01T00:00:00.000Z' },
      { issueExternalId: 'issue-1', commentExternalId: 'comment-1', url: CLIP, title: 'clip.gif', kind: 'file', inline: true, createdAt: '2026-09-03T00:00:00.000Z' },
      { issueExternalId: 'issue-1', url: 'https://github.com/acme/x/pull/1', title: 'PR', kind: 'link', createdAt: '2026-09-01T00:00:00.000Z' },
    ])
    const before = await prisma.taskExternalAsset.findMany({ where: { sourceId: seeded.sourceId } })
    assert.deepEqual(
      before.map((asset) => `${asset.kind}:${asset.status}`).sort(),
      ['inline_image:pending', 'inline_image:pending', 'link:link'],
    )

    const seen = { stores: 0 }
    await fetchPendingAssets(prisma, {
      source,
      adapter: {
        fetchAsset: async (): Promise<AssetStream> => ({
          stream: Readable.from([Buffer.from('png-bytes')]),
          contentType: 'image/png',
          sizeBytes: 9,
        }),
      },
      context: connection(seeded),
      fileService: standInFileService(prisma, seen),
    })
    assert.equal(seen.stores, 2)

    const shot = await prisma.taskExternalAsset.findFirstOrThrow({ where: { externalUrl: SHOT } })
    const clip = await prisma.taskExternalAsset.findFirstOrThrow({ where: { externalUrl: CLIP } })
    assert.equal(shot.status, 'stored')
    assert.ok(shot.attachmentId)
    const task = await prisma.task.findFirstOrThrow({ where: { projectId: seeded.projectId } })
    assert.equal(task.detail, `Broken: ![shot](/api/attachments/${shot.attachmentId})`)
    const body = (await prisma.taskComment.findFirstOrThrow({ where: { sourceId: seeded.sourceId } })).body
    assert.equal(body, `See ![](/api/attachments/${shot.attachmentId}) and ![](/api/attachments/${clip.attachmentId})`)

    const stored = await prisma.attachment.findUniqueOrThrow({ where: { id: clip.attachmentId! } })
    assert.equal(stored.taskId, task.id)
    assert.ok(stored.taskCommentId, 'a comment’s image is linked to the comment too')
    assert.equal(stored.uploaderId, null)

    // The next changed item writes the provider's description again; the
    // stored image must not flip back to the provider URL.
    await applyInboundItem(prisma, applyContext(seeded), item({ title: 'Retitled', updatedAt: '2026-09-09T00:00:00.000Z' }))
    const reapplied = await prisma.task.findUniqueOrThrow({ where: { id: task.id } })
    assert.equal(reapplied.detail, `Broken: ![shot](/api/attachments/${shot.attachmentId})`)

    // Re-applying the same attachments is idempotent by (sourceId, url).
    await applyInboundAssets(prisma, source, [
      { issueExternalId: 'issue-1', url: SHOT, title: null, kind: 'file', inline: true, createdAt: '2026-09-01T00:00:00.000Z' },
    ])
    assert.equal(await prisma.taskExternalAsset.count({ where: { sourceId: seeded.sourceId } }), 3)
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('three failed fetches mark the file failed and leave the text alone', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    await applyInboundItem(prisma, applyContext(seeded), item())
    const source = activityContext(seeded)
    await applyInboundAssets(prisma, source, [
      { issueExternalId: 'issue-1', url: SHOT, title: null, kind: 'file', inline: true, createdAt: '2026-09-01T00:00:00.000Z' },
    ])
    const seen = { stores: 0 }
    const run = () =>
      fetchPendingAssets(prisma, {
        source,
        adapter: {
          fetchAsset: async () => {
            throw new SourceHttpError(500, 'upstream down')
          },
        },
        context: connection(seeded),
        fileService: standInFileService(prisma, seen),
      })

    await run()
    let asset = await prisma.taskExternalAsset.findFirstOrThrow({ where: { externalUrl: SHOT } })
    assert.equal(asset.status, 'pending')
    assert.equal(asset.attempts, 1)
    assert.equal(asset.lastError, 'ASSET_HTTP_500')
    await run()
    await run()
    asset = await prisma.taskExternalAsset.findFirstOrThrow({ where: { externalUrl: SHOT } })
    assert.equal(asset.status, 'failed')
    assert.equal(asset.attempts, 3)
    assert.equal(asset.attachmentId, null)
    // A failed row is not re-listed.
    await run()
    assert.equal((await prisma.taskExternalAsset.findFirstOrThrow({ where: { externalUrl: SHOT } })).attempts, 3)
    assert.equal(seen.stores, 0)
    const task = await prisma.task.findFirstOrThrow({ where: { projectId: seeded.projectId } })
    assert.equal(task.detail, `Broken: ![shot](${SHOT})`)
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('a 26 MiB provider file is refused before the store and fails at once', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    await applyInboundItem(prisma, applyContext(seeded), item())
    const source = activityContext(seeded)
    await applyInboundAssets(prisma, source, [
      { issueExternalId: 'issue-1', url: SHOT, title: null, kind: 'file', inline: true, createdAt: '2026-09-01T00:00:00.000Z' },
    ])
    const seen = { stores: 0 }
    await fetchPendingAssets(prisma, {
      source,
      adapter: {
        // The adapter's real path: the provider's response through the
        // streaming envelope, which reads the declared length first.
        fetchAsset: async () =>
          streamFromSourceResponse(
            new Response(new Uint8Array(16), {
              status: 200,
              headers: { 'content-length': String(26 * MIB), 'content-type': 'image/png' },
            }),
          ),
      },
      context: connection(seeded),
      fileService: standInFileService(prisma, seen),
    })
    assert.equal(seen.stores, 0, 'the store was never handed the stream')
    const asset = await prisma.taskExternalAsset.findFirstOrThrow({ where: { externalUrl: SHOT } })
    assert.equal(asset.status, 'failed')
    assert.equal(asset.lastError, 'ASSET_TOO_LARGE')
    assert.equal(asset.attempts, 1)
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})
