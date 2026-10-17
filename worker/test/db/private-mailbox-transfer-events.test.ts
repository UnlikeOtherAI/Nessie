import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { transferPrivateMailbox } from '@nessie/team-admin'
import { recordMailboxStatus } from '../../src/control/mail-arrival-events.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('transfer kills old event lease and new owner starts an inert baseline with no history replay', async (t) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `mail-transfer-events-${randomUUID()}` } })
  const users = await Promise.all(['previous', 'next'].map((name) => prisma.user.create({ data: {
    displayName: name, email: `${name}-${randomUUID()}@example.test`,
  } })))
  const [previous, next] = users
  assert(previous && next)
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Transfer events' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Transfer events' } })
  for (const user of users) {
    await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role: 'member' } })
    await prisma.organizationPrincipal.create({ data: { organizationId: organization.id, userId: user.id,
      uoaSub: null } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
  }
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } })
    await prisma.$disconnect()
  })
  const claimId = randomUUID()
  const status = { uidNext: 5, uidValidity: 1, messagesVisible: 4 }
  const connection = await prisma.mailboxConnection.create({ data: {
    organizationId: organization.id, ownerUserId: previous.id, createdByUserId: previous.id,
    username: 'fixture', label: 'Private', address: `private-${randomUUID()}@example.test`,
    imapHost: 'mail.example.test', imapPort: 993, smtpHost: 'mail.example.test', smtpPort: 465,
    eventClaimId: claimId, eventLeaseUntil: new Date(Date.now() + 90_000), mailStatus: JSON.stringify(status),
  } })
  let wakes = 0
  const published: unknown[] = []
  const deps = { prisma, onArrival: async () => { wakes++ }, realtimeTransport: {
    publishWs: async (scopes: unknown) => { published.push(scopes) },
  } }
  await transferPrivateMailbox(prisma, { organizationId: organization.id, connectionId: connection.id,
    ownerUserId: previous.id, recipientUserId: next.id, teamId: team.id, requestId: randomUUID() }, {
    authorizeRecipient: async () => true,
  })
  await recordMailboxStatus(deps, connection, claimId, { ...status, uidNext: 6 })
  assert.equal(wakes, 0)
  assert.equal(published.length, 0)
  const nextClaim = randomUUID()
  const current = await prisma.mailboxConnection.update({ where: { id: connection.id }, data: {
    eventClaimId: nextClaim, eventLeaseUntil: new Date(Date.now() + 90_000),
  } })
  await recordMailboxStatus(deps, current, nextClaim, { ...status, uidNext: 6 }, true)
  assert.equal(wakes, 0, 'recipient baseline does not replay previous owner mail')
  await recordMailboxStatus(deps, current, nextClaim, { ...status, uidNext: 7 })
  assert.equal(wakes, 1)
  assert.deepEqual(published, [[{ kind: 'user', organizationId: organization.id, userId: next.id }]])
})
