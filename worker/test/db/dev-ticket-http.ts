import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { DevThreadLink, PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { registerDevMachineRoutes } from '../../../api/src/routes/dev-machines.js'
import type { RouteDeps } from '../../../api/src/routes/types.js'
import type { seedTicketWork } from './ticket-work-fixture.js'
import { reserveTicketWriter } from '@nessie/executor-manage'
import type { TicketWriter } from '../../src/run/dev-ticket-writer.js'

export async function checkReadOnlyHttp(prisma: PrismaClient, seed: Awaited<ReturnType<typeof seedTicketWork>>,
  machineId: string, link: DevThreadLink) {
  const actor = seed.actorContext
  const deps = { prisma, encryptionKeyRing: 'dev-fixture',
    requireActorContext: () => actor, requireUserActor: () => true,
    taskVisibilityFor: () => ({ accessibleProjectIds: [seed.projectId], actorUserId: seed.editorId,
      includePublicProjects: true, teamId: seed.teamId }),
    personDisplays: { resolve: async () => [{ userId: seed.editorId, displayName: 'Computer owner' }] },
  } as unknown as RouteDeps
  await prisma.executor.update({ where: { id: machineId }, data: { scopeKind: 'private' } })
  const app = Fastify()
  registerDevMachineRoutes(app, deps)
  try {
    const response = await app.inject({ method: 'POST',
      url: '/api/v1/executors/' + machineId + '/t3-sessions/' + link.threadId + '/send',
      payload: { message: 'This must stay in the ticket.' } })
    assert.equal(response.statusCode, 409, response.body)
    assert.match(response.body, /SESSION_READ_ONLY/)
  } finally {
    await app.close()
    await prisma.executor.update({ where: { id: machineId }, data: { scopeKind: 'organization' } })
  }
}

export async function checkLegacyLink(prisma: PrismaClient, writer: TicketWriter, link: DevThreadLink) {
  const rollback = new Error('rollback legacy fixture')
  await assert.rejects(prisma.$transaction(async tx => {
    await tx.devTicketWriter.delete({ where: { id: writer.id } })
    await tx.devThreadLink.update({ where: { id: link.id }, data: { state: 'closed' } })
    const claim = () => reserveTicketWriter(tx, { ...writer, source: 't3', id: randomUUID(), requestKey: randomUUID() })
    assert.equal(await claim(), false)
    await tx.devThreadLink.update({ where: { id: link.id }, data: { fencedAt: new Date() } })
    assert.equal(await claim(), true)
    throw rollback
  }), e => e === rollback)
}
