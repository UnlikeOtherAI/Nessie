import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { itemFingerprint, type NormalisedItem } from '@nessie/board-sources'
import { applyInboundItem } from '../src/board-source-apply.js'
import { removeInboundItems } from '../src/board-source-remove.js'
import { registerTicketPublicationStage } from '../src/ticket-publication-stage.js'
import { seedTicketPublication } from './ticket-publication-db-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

for (const action of ['apply', 'remove'] as const) {
  dbTest(`ordinary source ${action} takes the task before the project while real publication staging holds it`,
    { timeout: 20_000 }, async t => {
      const s = await seedTicketPublication()
      t.after(s.cleanup)
      const link = await s.prisma.taskExternalLink.findUniqueOrThrow({ where: { taskId: s.task.id } })
      const item: NormalisedItem = { externalId: link.externalId, externalKey: 'KM-1',
        url: link.externalUrl, title: 'Login fails', description: '', stateId: 'todo', stateName: 'Todo',
        assignee: null, priority: 'medium', dueDate: null, labels: [], fields: {}, archived: false,
        createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-08T00:00:00Z' }
      await s.prisma.taskExternalLink.update({ where: { id: link.id }, data: {
        inboundFingerprint: itemFingerprint(item, []), outboundFingerprint: null } })
      let held!: () => void
      const locked = new Promise<void>(resolve => { held = resolve })
      let release!: () => void
      const proceed = new Promise<void>(resolve => { release = resolve })
      let waiting!: () => void
      const attempted = new Promise<void>(resolve => { waiting = resolve })
      const taskQuery = (args: unknown) => /tasks/.test(JSON.stringify(args))
        && /FOR (NO KEY )?UPDATE/.test(JSON.stringify(args))
      let first = true
      const staging = s.prisma.$extends({ query: { async $queryRaw({ args, query }) {
        const result = await query(args)
        if (first && taskQuery(args)) {
          first = false; held(); await proceed
        }
        return result
      } } }) as unknown as PrismaClient
      const syncing = s.prisma.$extends({ query: { async $queryRaw({ args, query }) {
        if (taskQuery(args)) waiting()
        return query(args)
      } } }) as unknown as PrismaClient
      const stage = registerTicketPublicationStage(staging, s.input)
      await locked
      const inbound = action === 'apply' ? applyInboundItem(syncing, { id: s.source.id,
        organizationId: s.org.id, projectId: s.project.id, provider: 'linear', stateMapping: [],
        fieldMappings: [], identityByExternalUserId: new Map() }, item)
        : removeInboundItems(syncing, s.source, [link.externalId])
      await attempted
      release()
      const [publication] = await Promise.all([stage, inbound])
      assert.ok(publication.publicationId)
      assert.equal(await s.prisma.ticketCommentPublication.count({ where: { taskId: s.task.id } }), 1)
      const updated = await s.prisma.taskExternalLink.findUniqueOrThrow({ where: { id: link.id } })
      assert.equal(updated.remoteDeletedAt !== null,
        action === 'remove')
    })
}
