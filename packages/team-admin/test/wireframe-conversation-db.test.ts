import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { ensureWireframeConversation, isWireframeConversation } from '../src/wireframe-conversation.js'
import { WIREFRAME_DESIGNER_BLUEPRINT } from '../src/wireframe-designer.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

test('the designer enables only its document tools and never writes protected grant keys', () => {
  const policy = WIREFRAME_DESIGNER_BLUEPRINT.toolPolicy
  assert.deepEqual(Object.keys(policy).filter(id => policy[id]).sort(),
    ['html_file_edit', 'html_file_read', 'kb_page_presence', 'skill_read', 'skills_list',
      'wireframe_package_edit', 'wireframe_package_read'])
  for (const tool of BUILTIN_TOOL_DEFINITIONS.filter(tool => tool.requiresExplicitGrant)) {
    assert.equal(Object.hasOwn(policy, tool.id), false)
  }
})

dbTest('a private editor conversation is unique per person, team and package', async t => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `wireframe-chat-${randomUUID()}` } })
  const users = await Promise.all([0, 1].map(() => prisma.user.create({ data: {} })))
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: users.map(user => user.id) } } })
    await prisma.$disconnect()
  })
  await prisma.organizationMember.createMany({ data: users.map(user => ({
    organizationId: organization.id, userId: user.id,
  })) })
  const project = await prisma.project.create({ data: { name: 'Chat test', organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: 'Team', projectId: project.id } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const owner = { organizationId: organization.id, teamId: team.id, userId: users[0]!.id, pageId: randomUUID() }
  const first = await ensureWireframeConversation(prisma, owner)
  const repeats = await Promise.all([0, 1, 2].map(() => ensureWireframeConversation(prisma, owner)))
  for (const repeated of repeats) assert.deepEqual(repeated, first)
  const otherPackage = await ensureWireframeConversation(prisma, { ...owner, pageId: randomUUID() })
  const otherPerson = await ensureWireframeConversation(prisma, { ...owner, userId: users[1]!.id })
  assert.notEqual(first.threadId, otherPackage.threadId)
  assert.notEqual(first.threadId, otherPerson.threadId)
  assert.notEqual(first.channelId, otherPerson.channelId)
  assert.equal(await isWireframeConversation(prisma, { ...owner, ...first }), true)
  assert.equal(await isWireframeConversation(prisma, { ...owner, threadId: otherPackage.threadId }), false)
  assert.equal(await isWireframeConversation(prisma, { ...owner, threadId: otherPerson.threadId }), false)
  assert.equal(await isWireframeConversation(prisma, { ...owner, ...first, teamId: randomUUID() }), false)
  assert.equal(await isWireframeConversation(prisma, { ...owner, ...first, userId: users[1]!.id }), false)
  const channel = await prisma.channel.findUniqueOrThrow({ where: { id: first.channelId }, include: { members: true } })
  assert.equal(channel.visibility, 'private')
  assert.deepEqual(channel.members.map(member => member.userId), [owner.userId])
  const agent = await prisma.agent.findUniqueOrThrow({ where: { id: first.agentId } })
  // The Low tier of the organisation's models, never a named model, and quick to begin.
  assert.deepEqual([agent.modelTier, agent.thinking, agent.provider, agent.model], ['low', 'quick', null, null])
})
