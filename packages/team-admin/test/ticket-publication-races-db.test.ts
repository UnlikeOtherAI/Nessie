import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { discardTicketCommentPublication } from '../src/ticket-publication-cleanup.js'
import { hasUnsettledTicketPublications } from '../src/ticket-publication-route-fence.js'
import { registerTicketPublicationStage } from '../src/ticket-publication-stage.js'
import { lockTicketForWork } from '../src/ticket-work-lock.js'
import { seedTicketPublication } from './ticket-publication-db-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('cleanup claims before reading the final copy inventory, including a concurrently admitted copy', async t => {
  const s = await seedTicketPublication()
  t.after(s.cleanup)
  const original = await s.files.store({ organizationId: s.org.id, uploaderId: s.user.id,
    filename: 'proof.gif', mime: 'image/gif', body: Readable.from(Buffer.from('GIF89a-fixture')),
    attribution: { organizationId: s.org.id, actorId: s.user.id, userId: s.user.id } })
  const { publicationId } = await registerTicketPublicationStage(s.prisma, s.input)
  const attribution = { organizationId: s.org.id, actorId: s.agent.id, actorType: 'agent' as const,
    userId: null, agentId: s.agent.id, runId: s.run.id, taskId: s.task.id }
  const copies = await Promise.all([0, 1].map(() => s.files.copy(original.attachment.id, {
    organizationId: s.org.id, uploaderId: null, scope: { projectId: s.project.id, teamId: s.team.id }, attribution,
  })))
  assert.ok(copies[0] && copies[1])
  const inventory = copies.map(copy => ({ attachmentId: copy!.attachment.id }))
  await s.prisma.ticketCommentPublication.update({ where: { id: publicationId }, data: { files: [inventory[0]!] } })
  let appended = false
  const competing = s.prisma.$extends({ query: { ticketCommentPublication: {
    async updateMany({ args, query }) {
      if (!appended && args.data.state === 'discarded') {
        appended = true
        // This committed append lands after cleanup's initial snapshot and before its state claim.
        await s.prisma.ticketCommentPublication.updateMany({ where: { id: publicationId, state: 'staging' },
          data: { files: inventory } })
      }
      return query(args)
    },
  } } }) as unknown as PrismaClient
  assert.equal(await discardTicketCommentPublication(competing, s.files, {
    organizationId: s.org.id, teamId: s.team.id, publicationId,
  }), true)
  assert.equal(appended, true)
  const discarded = await s.prisma.ticketCommentPublication.findUniqueOrThrow({ where: { id: publicationId } })
  assert.deepEqual(discarded.files, [])
  assert.equal(await s.prisma.attachment.count({ where: { organizationId: s.org.id } }), 1)
  const usage = await s.prisma.storageUsageEvent.aggregate({ where: { organizationId: s.org.id, uploaderId: null },
    _sum: { deltaBytes: true } })
  assert.equal(usage._sum.deltaBytes, 0n)
})

dbTest('stage admission and route migration serialize before checking publication effects', async t => {
  const s = await seedTicketPublication()
  t.after(s.cleanup)
  let reachedInsert!: () => void
  const inserting = new Promise<void>(resolve => { reachedInsert = resolve })
  let allowInsert!: () => void
  const release = new Promise<void>(resolve => { allowInsert = resolve })
  const stagingClient = s.prisma.$extends({ query: { ticketCommentPublication: {
    async create({ args, query }) {
      reachedInsert()
      await release
      return query(args)
    },
  } } }) as unknown as PrismaClient
  const stage = registerTicketPublicationStage(stagingClient, s.input)
  await inserting
  let migrationStarted!: () => void
  const attempted = new Promise<void>(resolve => { migrationStarted = resolve })
  const migration = s.prisma.$transaction(async tx => {
    migrationStarted()
    await lockTicketForWork(tx, s.task.id)
    await tx.$queryRaw`SELECT id FROM projects WHERE id = ${s.project.id}::uuid FOR UPDATE`
    return hasUnsettledTicketPublications(tx, { organizationId: s.org.id, taskIds: [s.task.id] })
  })
  await attempted
  allowInsert()
  await stage
  assert.equal(await migration, true, 'migration must observe the staging row admitted under its lock')
})

dbTest('a migration that wins the task lock invalidates stage admission before its row is registered', async t => {
  const s = await seedTicketPublication()
  t.after(s.cleanup)
  let beginStage!: () => void
  const ready = new Promise<void>(resolve => { beginStage = resolve })
  let finishMigration!: () => void
  const release = new Promise<void>(resolve => { finishMigration = resolve })
  const migration = s.prisma.$transaction(async tx => {
    await lockTicketForWork(tx, s.task.id)
    await tx.$queryRaw`SELECT id FROM projects WHERE id = ${s.project.id}::uuid FOR UPDATE`
    assert.equal(await hasUnsettledTicketPublications(tx, { organizationId: s.org.id, taskIds: [s.task.id] }), false)
    beginStage()
    await release
    await tx.agentTicketWork.update({ where: { id: s.work.id }, data: { status: 'cancelled', endedAt: new Date(), endedReason: 'left_flow' } })
  })
  await ready
  let candidateRead!: () => void
  const candidateReady = new Promise<void>(resolve => { candidateRead = resolve })
  let returnCandidate!: () => void
  const candidateRelease = new Promise<void>(resolve => { returnCandidate = resolve })
  let first = true
  const candidateClient = s.prisma.$extends({ query: { channel: {
    async findFirst({ args, query }) {
      const channel = await query(args)
      if (first) {
        first = false
        assert.ok(channel, 'the final candidate read must still admit the private home')
        candidateRead()
        await candidateRelease
      }
      return channel
    },
  } } }) as unknown as PrismaClient
  const stage = registerTicketPublicationStage(candidateClient, s.input)
  // The final candidate read has completed with valid pre-migration data.
  // Return that stale candidate only after migration commits; admission must recheck it under the lock.
  await candidateReady
  finishMigration()
  await migration
  returnCandidate()
  await assert.rejects(stage)
  assert.equal(await s.prisma.ticketCommentPublication.count({ where: { organizationId: s.org.id } }), 0)
})
