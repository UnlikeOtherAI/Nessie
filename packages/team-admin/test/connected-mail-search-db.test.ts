import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { generatorSetOf, searchEntities, type SearchContinuationCodec, type SearchViewer } from '@nessie/retrieval'
import { decodeCompositeEntityId, type ConnectedMailThreadSummary } from '@nessie/schemas'

import type { listConnectedMailThreads } from '../src/connected-mail.js'
import { createConnectedMailSearchGenerator } from '../src/connected-mail-unified.js'

/**
 * Who connected mail searches for, over the real account tables
 * (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md, evals ML-F4, ML-F6, ML-H1).
 *
 * Team A shares a support mailbox; Ada has a private mailbox of her own; team
 * B shares a sibling mailbox. Every provider answers the same matching thread,
 * so only the account list decides what each person sees and which accounts
 * coverage names.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip
const codec: SearchContinuationCodec = {
  seal: (payload) => Buffer.from(JSON.stringify(payload)).toString('base64url'),
  open: (token) => JSON.parse(Buffer.from(token, 'base64url').toString('utf8')) as unknown,
}

dbTest('connected mail searches only the accounts the person may read in the selected team', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID().slice(0, 8)
  const users = await Promise.all(['Ada', 'Ben', 'Dev', 'Owen'].map((name) => prisma.user.create({
    data: { displayName: `${name} ${suffix}`, email: `${name.toLowerCase()}-${suffix}@mail-search.test` } })))
  const [ada, ben, dev, owen] = users as [typeof users[number], typeof users[number], typeof users[number],
    typeof users[number]]
  const org = await prisma.organization.create({ data: { name: `mail-search-${suffix}` } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } })
    await prisma.$disconnect()
  })
  await prisma.organizationMember.createMany({ data: [
    ...[ada, ben, dev].map((user) => ({ organizationId: org.id, userId: user.id, role: 'member' as const })),
    { organizationId: org.id, userId: owen.id, role: 'admin' as const },
  ] })
  const teamWith = async (name: string, memberIds: string[]) => {
    const home = await prisma.project.create({ data: { organizationId: org.id, name: `${name} home` } })
    const team = await prisma.team.create({ data: { name, projectId: home.id } })
    await prisma.project.update({ where: { id: home.id }, data: { teamId: team.id } })
    await prisma.teamMember.createMany({ data: memberIds.map((userId) => ({ teamId: team.id, userId })) })
    return team
  }
  const teamA = await teamWith(`A ${suffix}`, [ada.id, ben.id, owen.id])
  const teamB = await teamWith(`B ${suffix}`, [dev.id, owen.id])
  const mailbox = (label: string, owner: { ownerUserId?: string; teamId?: string; clientsOnly?: boolean }) =>
    prisma.mailboxConnection.create({ data: { organizationId: org.id, label, address: `${randomUUID()}@mail.test`,
      username: label, imapHost: 'imap.example.test', imapPort: 993, smtpHost: 'smtp.example.test', smtpPort: 465,
      smtpSecurity: 'tls', createdByUserId: owen.id, ...owner } })
  const support = await mailbox('Support A', { teamId: teamA.id })
  const intake = await mailbox('Clients intake A', { teamId: teamA.id, clientsOnly: true })
  const private_ = await mailbox('Ada private', { ownerUserId: ada.id })
  const sibling = await mailbox('Support B', { teamId: teamB.id })

  const asked: string[] = []
  const list = (async (_prisma, _actor, input) => {
    asked.push(input.accountId)
    const item: ConnectedMailThreadSummary = { id: `thread-${input.accountId}`, from: 'Supplier', subject: 'Delivery',
      snippet: 'Promised delivery', receivedAt: '2026-12-01T09:00:00.000Z', unread: false, hasAttachments: false,
      messageCount: 1 }
    return { items: [item] }
  }) as typeof listConnectedMailThreads
  const search = async (viewer: SearchViewer) => {
    asked.length = 0
    const result = await searchEntities({
      viewer, request: { query: 'delivery', mode: 'lexical', kinds: ['mail_thread'] },
      generators: generatorSetOf(createConnectedMailSearchGenerator(prisma, {}, { encryptionSecret: 'unused' },
        { provider: { list } })),
      embedQuery: async () => null, embeddingModel: null, continuation: codec,
    })
    return {
      accounts: result.hits.map((hit) => decodeCompositeEntityId('mail_thread', hit.card.ref.id)?.[1]),
      sources: result.coverage.find((entry) => entry.kind === 'mail_thread'),
      asked: [...asked],
    }
  }
  const viewer = (userId: string, teamId: string): SearchViewer => ({ organizationId: org.id, teamId, userId })

  await t.test('each person searches their own accounts and the shared mailboxes of the team they stand in',
    async () => {
      const ada_ = await search(viewer(ada.id, teamA.id))
      assert.deepEqual(new Set(ada_.accounts), new Set([support.id, private_.id]))
      assert.deepEqual(new Set(ada_.asked), new Set([support.id, private_.id]))
      // Another person's private mailbox is never asked, never found and never named.
      const ben_ = await search(viewer(ben.id, teamA.id))
      assert.deepEqual(ben_.accounts, [support.id])
      assert.deepEqual(ben_.asked, [support.id])
      assert.deepEqual(ben_.sources, { kind: 'mail_thread', state: 'searched', more: false,
        sources: [{ label: 'Support A', state: 'searched' }] })
      // A Clients-only intake mailbox is Clients history, not anybody's Mail.
      assert.ok(!ada_.asked.includes(intake.id))
    })

  await t.test('the selected team is the boundary in both directions, for an organisation admin too', async () => {
    assert.deepEqual((await search(viewer(owen.id, teamA.id))).accounts, [support.id])
    assert.deepEqual((await search(viewer(owen.id, teamB.id))).accounts, [sibling.id])
    const dev_ = await search(viewer(dev.id, teamB.id))
    assert.deepEqual(dev_.accounts, [sibling.id])
    assert.ok(!dev_.asked.includes(support.id))
    // Standing in a team they are not in, a person reaches no shared mailbox of it.
    const outside = await search(viewer(dev.id, teamA.id))
    assert.deepEqual(outside.asked, [])
    assert.deepEqual(outside.sources, { kind: 'mail_thread', state: 'not_connected' })
  })

  await t.test('a revoked grant takes the shared mailbox out of the search and out of coverage', async () => {
    assert.deepEqual((await search(viewer(ben.id, teamA.id))).accounts, [support.id], 'the matched allow')
    await prisma.teamMember.delete({ where: { teamId_userId: { teamId: teamA.id, userId: ben.id } } })
    const revoked = await search(viewer(ben.id, teamA.id))
    assert.deepEqual(revoked.asked, [])
    assert.deepEqual(revoked.sources, { kind: 'mail_thread', state: 'not_connected' })
  })
})
