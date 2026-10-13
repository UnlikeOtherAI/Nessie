import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { createAgentMailbox, loadAgentMailbox, updateAgentMailbox,
  mailboxLabelFromName } from '../src/agent-mailbox.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
test('address labels normalize accents and separators without inventing a non-ASCII name', () => {
  assert.equal(mailboxLabelFromName(' René Research '), 'rene-research')
  assert.equal(mailboxLabelFromName('Jane Smith', '.'), 'jane.smith')
  assert.equal(mailboxLabelFromName('研究'), '')
})

dbTest('mailbox identities preserve PA collision reservations across teams and pause/resume', async () => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `email-identity-${randomUUID()}` } })
  const users = await Promise.all([0, 1].map(async () => prisma.user.create({ data: {
    email: `${randomUUID()}@test.local`, displayName: 'Test principal',
  } })))
  try {
    const teams = await Promise.all([0, 1].map(async (index) => {
      const project = await prisma.project.create({ data: { name: `Team ${index}`, organizationId: org.id } })
      const team = await prisma.team.create({ data: { name: `Team ${index}`, projectId: project.id } })
      await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
      return team
    }))
    const agent = await prisma.agent.create({ data: { name: 'Personal Assistant', role: 'assistant',
      organizationId: org.id, agentKind: 'personal_assistant', systemManaged: true,
      surfacePolicy: 'dm_only', delegationMode: 'act_as_requesting_user' } })
    const create = (user: number, team: number) => createAgentMailbox(prisma, {
      agentId: agent.id, organizationId: org.id, teamId: teams[team].id,
      createdByUserId: users[user].id, principalUserId: users[user].id,
      defaultDomain: `team${team}.example.nessie.works`, localPart: 'jane.smith.pa',
      personalAssignment: { principalRef: `subject-${users[user].id}`, baseLabel: 'jane.smith' },
    })
    const mailboxes = await Promise.all([create(0, 0), create(1, 0)])
    assert.equal(new Set(mailboxes.map((row) => row.address.split('@')[0])).size, 2)
    const otherTeam = await create(0, 1)
    assert.equal(otherTeam.address.split('@')[0], mailboxes[0].address.split('@')[0])
    assert.equal(await loadAgentMailbox(prisma, { agentId: agent.id, organizationId: org.id,
      teamId: teams[0].id, principalUserId: randomUUID() }), null)
    const first = mailboxes[0]
    assert.equal(first.enabled, true)
    assert.equal(first.canSend, false)
    await updateAgentMailbox(prisma, { mailboxId: first.id, organizationId: org.id,
      teamId: teams[0].id, canSend: true })
    const paused = await updateAgentMailbox(prisma, { mailboxId: first.id, organizationId: org.id,
      teamId: teams[0].id, enabled: false })
    assert.equal(paused?.canSend, false)
    assert.equal(paused?.address, first.address)
    const resumed = await updateAgentMailbox(prisma, { mailboxId: first.id, organizationId: org.id,
      teamId: teams[0].id, enabled: true })
    assert.equal(resumed?.id, first.id)
    assert.equal(resumed?.canSend, false)
  } finally {
    await prisma.agentMailbox.deleteMany({ where: { organizationId: org.id } })
    await prisma.personalAssistantMailAssignment.deleteMany({ where: { organizationId: org.id } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: users.map((row) => row.id) } } })
    await prisma.$disconnect()
  }
})

dbTest('ordinary agent names are atomically unique within a team across Unicode/case variants', async () => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `email-names-${randomUUID()}` } })
  try {
    const project = await prisma.project.create({ data: { name: 'Names', organizationId: org.id } })
    const team = await prisma.team.create({ data: { name: 'Names', projectId: project.id } })
    const outcomes = await Promise.allSettled([' René ', 'RENE\u0301'].map((name) => prisma.agent.create({
      data: { name, organizationId: org.id, teamId: team.id, role: 'assistant' },
    })))
    assert.equal(outcomes.filter((row) => row.status === 'fulfilled').length, 1)
    const loser = outcomes.find((row) => row.status === 'rejected') as PromiseRejectedResult
    assert.equal(loser.reason.code, 'P2002')
  } finally {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.$disconnect()
  }
})
