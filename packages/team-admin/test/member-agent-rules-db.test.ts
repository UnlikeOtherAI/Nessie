import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { MEMBER_AGENT_RULES_SETTING_KEY } from '@nessie/schemas'

import {
  addGuidanceLine,
  agentsRefusedToMember,
  readMemberAgentRules,
  readMemberRunRules,
  setMemberAgentHours,
  setMemberAllowedAgents,
  writeMemberSupervision,
} from '../src/index.js'

/**
 * A member's agent rules as stored (docs/standards/member-agent-rules.md):
 * one team's rules never touch another's, concurrent writes keep each other's
 * changes, a malformed value reads as none, and the allowed list applies only
 * while the member is supervised and never to their own assistant.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('agent rules are one team\'s and survive concurrent writers', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `rules-ta-${suffix}` } })
  const [projectOne, projectTwo] = await Promise.all(['one', 'two'].map((name) =>
    prisma.project.create({ data: { name: `rules-${name}-${suffix}`, organizationId: organization.id } })))
  const teamOne = await prisma.team.create({ data: { name: `one-${suffix}`, projectId: projectOne!.id } })
  const teamTwo = await prisma.team.create({ data: { name: `two-${suffix}`, projectId: projectTwo!.id } })
  const [child, admin] = await Promise.all(['child', 'admin'].map((name) =>
    prisma.user.create({ data: { displayName: name, email: `${name}-${suffix}@example.test` } })))
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: [child!.id, admin!.id] } } })
    await prisma.$disconnect()
  })
  const agent = await prisma.agent.create({ data: { name: 'Digit', organizationId: organization.id, teamId: teamOne.id } })
  const other = await prisma.agent.create({ data: { name: 'Lingo', organizationId: organization.id, teamId: teamOne.id } })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: child!.id, role: 'member' } })
  const assistant = await prisma.agent.create({ data: { name: 'PA', organizationId: organization.id,
    agentKind: 'personal_assistant', systemManaged: true,
    delegationMode: 'act_as_requesting_user', surfacePolicy: 'dm_only' } })
  const one = { organizationId: organization.id, teamId: teamOne.id, userId: child!.id }
  const two = { ...one, teamId: teamTwo.id }
  const author = { userId: admin!.id, requestId: `rules-${suffix}` }

  await t.test('lines written at once in two teams and twice in one are all kept', async () => {
    await Promise.all([
      addGuidanceLine(prisma, { kind: 'member', target: one }, author, { text: 'Napiš to česky.' }),
      addGuidanceLine(prisma, { kind: 'member', target: one }, author, { text: 'Give hints, not answers.' }),
      addGuidanceLine(prisma, { kind: 'member', target: two }, author, { text: 'Team two only.' }),
      setMemberAgentHours(prisma, one, author, { days: ['sat', 'sun'], start: '09:00', end: '18:00', timeZone: 'UTC' }),
    ])
    const first = await readMemberAgentRules(prisma, one)
    assert.deepEqual(first.guidance.map((line) => line.text).sort(), ['Give hints, not answers.', 'Napiš to česky.'])
    assert.deepEqual(first.hours?.days, ['sat', 'sun'])
    const second = await readMemberAgentRules(prisma, two)
    assert.deepEqual(second.guidance.map((line) => line.text), ['Team two only.'])
    assert.equal(second.hours, null)
    const rows = await prisma.scopedSetting.count({ where: { userId: child!.id, key: MEMBER_AGENT_RULES_SETTING_KEY } })
    assert.equal(rows, 1, 'one row per person, the team inside its value')
  })

  await t.test('the allowed list applies only while supervised, and never to their own assistant', async () => {
    await setMemberAllowedAgents(prisma, one, author, [agent.id])
    assert.deepEqual(await agentsRefusedToMember(prisma, one, [agent.id, other.id, assistant.id]), [],
      'an unsupervised member is refused nothing')
    await writeMemberSupervision(prisma, { ...one, supervised: true, ageBand: null, updatedByUserId: admin!.id })
    assert.deepEqual(await agentsRefusedToMember(prisma, one, [agent.id, other.id, assistant.id]), [other.id])
    assert.deepEqual(await agentsRefusedToMember(prisma, two, [other.id]), [], 'supervision is one team\'s')
    const run = await readMemberRunRules(prisma, one)
    assert.ok(run.supervision)
    assert.deepEqual(run.rules.allowedAgentIds, [agent.id])
  })

  await t.test('a malformed stored value reads as no rules', async () => {
    await prisma.scopedSetting.updateMany({ where: { userId: child!.id, key: MEMBER_AGENT_RULES_SETTING_KEY },
      data: { value: { [teamOne.id]: { guidance: 'not a list' } } } })
    const rules = await readMemberAgentRules(prisma, one)
    assert.deepEqual(rules, { guidance: [], hours: null, allowedAgentIds: [] })
  })
})
