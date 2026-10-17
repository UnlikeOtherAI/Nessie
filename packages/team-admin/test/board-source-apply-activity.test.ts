import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { itemFingerprint } from '@nessie/board-sources'

import { applyInboundItem } from '../src/board-source-apply.js'
import { applyInboundComments, removeInboundComments } from '../src/board-source-apply-activity.js'
import { reprojectIdentityLinks } from '../src/board-source-identity.js'
import { activityContext, applyContext, cleanup, comment, item, runDatabaseTest, seed, SHOT } from './board-source-apply-activity-fixture.js'
test('comments and files do not move the item fingerprint', () => {
  const bare = item()
  const withActivity = item({
    comments: [comment()],
    attachments: [
      { issueExternalId: 'issue-1', url: SHOT, title: null, kind: 'file', inline: true, createdAt: bare.createdAt },
    ],
  })
  // Otherwise every new comment would re-apply the whole issue and a
  // write-back's echo would stop being recognised as our own.
  assert.equal(itemFingerprint(withActivity, ['labels']), itemFingerprint(bare, ['labels']))
})

runDatabaseTest('an unchanged item still has its comments applied', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    await applyInboundItem(prisma, applyContext(seeded), item())
    const again = await applyInboundItem(prisma, applyContext(seeded), item({ comments: [comment()] }))
    assert.equal(again.applied, 'unchanged')
    const touched = await applyInboundComments(prisma, activityContext(seeded), [comment()])
    assert.equal(touched.size, 1)
    assert.equal(await prisma.taskComment.count({ where: { sourceId: seeded.sourceId } }), 1)
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('a provider label adopts the Nessie label a person made with the same name', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    const mine = await prisma.taskLabel.create({
      data: {
        organizationId: seeded.organizationId,
        projectId: seeded.projectId,
        boardId: seeded.defaultBoardId,
        name: 'bug',
        normalizedName: 'bug',
        color: '#6b7280',
        createdByUserId: seeded.userId,
      },
    })
    await applyInboundItem(
      prisma,
      applyContext(seeded),
      item({ labels: [{ id: 'linear-bug', label: 'Bug', color: '#eb5757' }] }),
    )
    const labels = await prisma.taskLabel.findMany({ where: { projectId: seeded.projectId } })
    assert.equal(labels.length, 1, 'adopted, not duplicated')
    assert.equal(labels[0]?.id, mine.id)
    assert.equal(labels[0]?.sourceId, seeded.sourceId)
    assert.equal(labels[0]?.externalId, 'linear-bug')
    assert.equal(labels[0]?.color, '#eb5757')
    const task = await prisma.task.findFirstOrThrow({ where: { projectId: seeded.projectId } })
    const links = await prisma.taskLabelLink.findMany({ where: { taskId: task.id } })
    assert.deepEqual(links.map((link) => link.labelId), [mine.id])
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('the sync replaces only the source-owned labels and keeps Nessie-only ones', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    const context = applyContext(seeded)
    await applyInboundItem(
      prisma,
      context,
      item({
        labels: [
          { id: 'l-bug', label: 'Bug', color: '#eb5757' },
          { id: 'l-web', label: 'Web', color: '#4ea7fc' },
        ],
      }),
    )
    const task = await prisma.task.findFirstOrThrow({ where: { projectId: seeded.projectId } })
    const local = await prisma.taskLabel.create({
      data: {
        organizationId: seeded.organizationId,
        projectId: seeded.projectId,
        boardId: seeded.defaultBoardId,
        name: 'Needs design',
        normalizedName: 'needs design',
      },
    })
    await prisma.taskLabelLink.create({ data: { taskId: task.id, labelId: local.id } })

    await applyInboundItem(
      prisma,
      context,
      item({
        updatedAt: '2026-09-05T00:00:00.000Z',
        labels: [
          { id: 'l-web', label: 'Web', color: '#4ea7fc' },
          { id: 'l-perf', label: 'Perf', color: '#f2c94c' },
        ],
      }),
    )
    const linked = await prisma.taskLabelLink.findMany({
      where: { taskId: task.id },
      include: { label: true },
    })
    assert.deepEqual(linked.map((link) => link.label.name).sort(), ['Needs design', 'Perf', 'Web'])
    const event = await prisma.taskEvent.findFirstOrThrow({
      where: { taskId: task.id, eventType: 'labels_changed' },
    })
    const payload = event.payload as { by: string; added: string[]; removed: string[] }
    assert.equal(payload.by, `source:${seeded.sourceId}`)
    assert.equal(payload.added.length, 1)
    assert.equal(payload.removed.length, 1)
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('a mirrored ticket on another board takes its source labels on that board, as a second row', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    const review = await prisma.board.create({
      data: { projectId: seeded.projectId, organizationId: seeded.organizationId, name: 'Review', position: 1 },
    })
    // A person made *perf* on the Review board before the ticket arrived there.
    const localPerf = await prisma.taskLabel.create({
      data: {
        organizationId: seeded.organizationId,
        projectId: seeded.projectId,
        boardId: review.id,
        name: 'perf',
        normalizedName: 'perf',
      },
    })
    const context = applyContext(seeded)
    const bug = { id: 'l-bug', label: 'Bug', color: '#eb5757' }
    const perf = { id: 'l-perf', label: 'Perf', color: '#f2c94c' }

    // ENG-1 stays on the default board (boardId null); ENG-2 is moved to Review.
    await applyInboundItem(prisma, context, item({ labels: [bug] }))
    const second = item({ externalId: 'issue-2', externalKey: 'ENG-2', labels: [] })
    const created = await applyInboundItem(prisma, context, second)
    assert.equal(created.applied, 'created')
    const onReview = (created as { taskId: string }).taskId
    await prisma.task.update({ where: { id: onReview }, data: { boardId: review.id } })

    const changed = { ...second, updatedAt: '2026-09-05T00:00:00.000Z', labels: [bug, perf] }
    const outcome = await applyInboundItem(prisma, context, changed)
    assert.equal(outcome.applied, 'updated')

    const rows = await prisma.taskLabel.findMany({
      where: { sourceId: seeded.sourceId, externalId: 'l-bug' },
      orderBy: { boardId: 'asc' },
    })
    assert.equal(rows.length, 2, 'one provider label, one row per board that needed it')
    assert.deepEqual(
      new Set(rows.map((row) => row.boardId)),
      new Set([seeded.defaultBoardId, review.id]),
    )
    assert.ok(rows.every((row) => row.name === 'Bug' && row.color === '#eb5757'))

    const reviewLinks = await prisma.taskLabelLink.findMany({
      where: { taskId: onReview },
      include: { label: true },
    })
    assert.ok(
      reviewLinks.every((link) => link.label.boardId === review.id),
      'every link of the moved ticket is to a label on its own board',
    )
    assert.deepEqual(reviewLinks.map((link) => link.label.name).sort(), ['Bug', 'Perf'])
    // Adoption is per board: Review's *perf* became the source's; the default
    // board has no *Perf*, because no ticket there needed one.
    const adopted = await prisma.taskLabel.findUniqueOrThrow({ where: { id: localPerf.id } })
    assert.equal(adopted.sourceId, seeded.sourceId)
    assert.equal(adopted.externalId, 'l-perf')
    assert.equal(
      await prisma.taskLabel.count({ where: { boardId: seeded.defaultBoardId, normalizedName: 'perf' } }),
      0,
    )

    const defaultTask = await prisma.task.findFirstOrThrow({
      where: { projectId: seeded.projectId, id: { not: onReview } },
      include: { labels: { include: { label: true } } },
    })
    assert.deepEqual(
      defaultTask.labels.map((link) => link.label.boardId),
      [seeded.defaultBoardId],
    )

    // The fingerprint never saw a board: the same item again is unchanged, and
    // the stored fingerprint is the item's own.
    const again = await applyInboundItem(prisma, context, changed)
    assert.equal(again.applied, 'unchanged')
    const link = await prisma.taskExternalLink.findFirstOrThrow({
      where: { sourceId: seeded.sourceId, externalId: 'issue-2' },
    })
    assert.equal(link.inboundFingerprint, itemFingerprint(changed, ['labels']))
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('comments insert, update when newer, soft-delete on removal, and skip restricted', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    await applyInboundItem(prisma, applyContext(seeded), item())
    const source = activityContext(seeded)
    await applyInboundComments(prisma, source, [
      comment(),
      comment({ externalId: 'comment-bot', author: null, authorDisplay: 'GitHub', body: 'Linked PR' }),
      comment({ externalId: 'comment-secret', restricted: true, body: 'Internal only' }),
      comment({ externalId: 'comment-orphan', issueExternalId: 'issue-not-mirrored' }),
    ])
    const rows = await prisma.taskComment.findMany({
      where: { sourceId: seeded.sourceId },
      orderBy: { externalId: 'asc' },
    })
    assert.deepEqual(rows.map((row) => row.externalId), ['comment-1', 'comment-bot'])
    const human = rows.find((row) => row.externalId === 'comment-1')
    assert.equal(human?.authorUserId, null)
    assert.equal(human?.externalAuthorExternalId, 'linear-alice')
    assert.equal(human?.externalAuthorDisplay, 'Alice Upstream')
    assert.equal(human?.createdAt.toISOString(), '2026-09-03T00:00:00.000Z')
    assert.equal(rows.find((row) => row.externalId === 'comment-bot')?.externalAuthorDisplay, 'GitHub')

    // Re-applying the same page is a no-op; an older copy never overwrites.
    await applyInboundComments(prisma, source, [comment({ body: 'Stale' })])
    assert.equal((await prisma.taskComment.findUniqueOrThrow({ where: { id: human!.id } })).body, 'First')

    await applyInboundComments(prisma, source, [
      comment({ body: 'Edited upstream', updatedAt: '2026-09-04T00:00:00.000Z', editedAt: '2026-09-04T00:00:00.000Z' }),
    ])
    const edited = await prisma.taskComment.findUniqueOrThrow({ where: { id: human!.id } })
    assert.equal(edited.body, 'Edited upstream')
    assert.equal(edited.editedAt?.toISOString(), '2026-09-04T00:00:00.000Z')

    await removeInboundComments(prisma, source, ['comment-1'])
    const removed = await prisma.taskComment.findUniqueOrThrow({ where: { id: human!.id } })
    assert.ok(removed.deletedAt)
    assert.equal(removed.body, '')
    // Deleted stays deleted: a later poll that still sees it does not revive it.
    await applyInboundComments(prisma, source, [
      comment({ body: 'Back?', updatedAt: '2026-09-06T00:00:00.000Z' }),
    ])
    assert.ok((await prisma.taskComment.findUniqueOrThrow({ where: { id: human!.id } })).deletedAt)

    const kinds = (await prisma.taskEvent.findMany({ where: { task: { projectId: seeded.projectId } } }))
      .map((event) => event.eventType)
    assert.equal(kinds.filter((kind) => kind === 'comment_added').length, 2)
    assert.equal(kinds.filter((kind) => kind === 'comment_edited').length, 1)
    assert.equal(kinds.filter((kind) => kind === 'comment_deleted').length, 1)
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('a mapping made later re-attributes the comments that provider user wrote', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    await applyInboundItem(prisma, applyContext(seeded), item())
    await applyInboundComments(prisma, activityContext(seeded), [comment()])
    const connectionRow = await prisma.boardSourceConnection.findFirstOrThrow({
      where: { organizationId: seeded.organizationId },
    })
    await reprojectIdentityLinks(
      prisma,
      { organizationId: seeded.organizationId, provider: 'linear', externalTenantKey: connectionRow.externalTenantId },
      [{ externalUserId: 'linear-alice', displayName: 'Alice Upstream', email: null, userId: seeded.userId, agentId: null }],
    )
    const row = await prisma.taskComment.findFirstOrThrow({ where: { sourceId: seeded.sourceId } })
    assert.equal(row.authorUserId, seeded.userId)
    // A person's name is never stored once we know who they are.
    assert.equal(row.externalAuthorDisplay, null)
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})
