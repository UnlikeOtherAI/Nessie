import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { recordMailboxFolderStatus } from '../../src/control/mail-folder-arrivals.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const folder = { id: 'Requests', name: 'Requests', excluded: false }
const baseline = { uidValidity: 12, uidNext: 31, messagesVisible: 30 }

databaseTest('folder arrival baselines, ranges and queued work share an ownership-fenced atomic cursor', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const user = await prisma.user.create({ data: { email: `folder-${suffix}@example.test`, displayName: 'Folder owner' } })
  const org = await prisma.organization.create({ data: { name: `Folder ${suffix}` } })
  t.after(async () => {
    await prisma.queueJob.deleteMany({ where: { idempotencyKey: { startsWith: `mail-folder-arrival:${mailbox.id}:` } } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'admin' } })
  await prisma.organizationPrincipal.create({ data: { organizationId: org.id, userId: user.id, uoaSub: null } })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Folder work' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Folder work' } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
  const claimId = randomUUID()
  const mailbox = await prisma.mailboxConnection.create({ data: {
    organizationId: org.id, ownerUserId: user.id, createdByUserId: user.id,
    address: `folder-${suffix}@example.test`, label: 'Folder mail', username: 'fixture',
    imapHost: 'imap.example.test', imapPort: 993, smtpHost: 'smtp.example.test', smtpPort: 587,
    eventClaimId: claimId, eventLeaseUntil: new Date(Date.now() + 90_000),
  } })
  const arrivals: Array<{ folder?: string; uidFrom: number; uidUntil: number; uidValidity: number }> = []
  let notices = 0
  const deps = { prisma, authorize: async () => 'allowed' as const,
    onArrival: async (_tx: unknown, arrival: (typeof arrivals)[number]) => { arrivals.push(arrival) },
    realtimeTransport: { publishWs: async () => { notices++ } } }
  const record = (status = baseline) => recordMailboxFolderStatus(deps,
    { connection: mailbox, claimId, folder, status })
  await record()
  assert.equal(arrivals.length, 0, 'existing folder history only establishes a baseline')
  const next = { ...baseline, uidNext: 33, messagesVisible: 32 }
  await Promise.all([record(next), record(next)])
  assert.equal(notices, 1)
  assert.equal(arrivals.length, 1, 'concurrent readers enqueue the same range only once')
  assert.deepEqual({ folder: arrivals[0]?.folder, uidFrom: arrivals[0]?.uidFrom,
    uidUntil: arrivals[0]?.uidUntil, uidValidity: arrivals[0]?.uidValidity },
  { folder: 'Requests', uidFrom: 31, uidUntil: 33, uidValidity: 12 })
  const failed = { ...next, uidNext: 34, messagesVisible: 33 }
  await assert.rejects(recordMailboxFolderStatus({ ...deps,
    onArrival: async () => { throw new Error('fixture queue admission failed') },
  }, { connection: mailbox, claimId, folder, status: failed }), /queue admission failed/)
  await record(failed)
  assert.equal(arrivals.at(-1)?.uidFrom, 33, 'failed queue admission cannot consume an arrival')
  await record({ ...failed, uidValidity: 13, uidNext: 11, messagesVisible: 10 })
  assert.equal(arrivals.length, 2, 'new UIDVALIDITY is another baseline')
  await prisma.mailboxConnection.update({ where: { id: mailbox.id }, data: { ownershipRevision: 1 } })
  await record({ ...failed, uidNext: 99 })
  assert.equal(arrivals.length, 2, 'old ownership capture cannot publish or advance folder state')
  const transferred = await prisma.mailboxConnection.findUniqueOrThrow({ where: { id: mailbox.id } })
  await recordMailboxFolderStatus(deps, { connection: transferred, claimId, folder,
    status: { ...failed, uidNext: 99 } })
  assert.equal(arrivals.length, 2, 'the new owner gets a baseline, never old folder history')
  const shared = await prisma.mailboxConnection.update({ where: { id: mailbox.id }, data: {
    ownerUserId: null, teamId: team.id, ownershipRevision: 2,
    mailAutomationSettings: { version: 1, teams: { [team.id]: {
      defaultAction: 'none', folderActions: { Requests: randomUUID() }, routingTriggerIds: {},
    } } },
  } })
  const endpoint = await prisma.commsEndpoint.create({ data: {
    organizationId: org.id, teamId: team.id, provider: 'email', externalAccountId: mailbox.id,
    mailboxConnectionId: mailbox.id, address: mailbox.address, label: 'Folder support',
    status: 'read_only', monitorUserId: user.id,
  } })
  const sharedRecord = (currentFolder = folder, status = baseline) => recordMailboxFolderStatus(deps,
    { connection: shared, claimId, folder: currentFolder, status })
  await sharedRecord()
  await sharedRecord(folder, next)
  const job = await prisma.queueJob.findFirstOrThrow({ where: {
    idempotencyKey: { startsWith: `mail-folder-arrival:${mailbox.id}:` },
  } })
  assert.deepEqual(job.payload, { endpointId: endpoint.id, folder: 'Requests', uidFrom: 31,
    uidUntil: 33, uidValidity: 12, automationExcluded: false })
  const junk = { id: 'ProviderJunk', name: 'Unwanted mail', excluded: true }
  await sharedRecord(junk)
  await sharedRecord(junk, next)
  assert.equal(await prisma.queueJob.count({ where: {
    idempotencyKey: { startsWith: `mail-folder-arrival:${mailbox.id}:` },
  } }), 1, 'provider Junk defaults to no Clients work')
  const denied = { ...deps, authorize: async () => 'unavailable' as const }
  await recordMailboxFolderStatus(denied, { connection: shared, claimId, folder, status: failed })
  assert.equal(await prisma.queueJob.count({ where: {
    idempotencyKey: { startsWith: `mail-folder-arrival:${mailbox.id}:` },
  } }), 1, 'unavailable authority fails closed')
})
