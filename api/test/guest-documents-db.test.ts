import assert from 'node:assert/strict'
import test from 'node:test'
import { canReadSpace, canWriteSpace, ensureMyDocsSpace, loadSpaceViewer, readableKnowledgeSpaceWhere } from '@nessie/knowledge'
import { resolveDisclosureViewer } from '@nessie/runtime'

import { guestTeam } from './guest-team-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

/**
 * A guest's documents against a real database (docs/standards/project-guests.md):
 * the spaces of their projects that the ordinary rules open to a member, and
 * their own My Docs; never another project's, one opened to the whole team from
 * elsewhere, or a private one. What an agent may look up for them has the same edges.
 */
dbTest('a guest reads and writes the documents of their projects, and their own', async t => {
  const team = await guestTeam(t)
  const { prisma, organizationId, teamId, guest, inside, outside } = team
  const viewerOf = (userId: string) => loadSpaceViewer(prisma, organizationId, { actorType: 'user', actorId: userId },
    { teamId, liveEntitlements: { kind: 'local', organizationId, userId } })
  const readable = async (userId: string) => {
    const rows = await prisma.knowledgeSpace.findMany({
      where: readableKnowledgeSpaceWhere(organizationId, await viewerOf(userId)) ?? { id: { in: [] } },
      select: { id: true },
    })
    return rows.map((row) => row.id)
  }
  assert.deepEqual(await readable(guest), [inside.spaceId])
  assert.ok((await readable(team.colleague)).includes(team.openDocs.spaceId), 'a colleague reads what is open to the team')

  const facts = async (id: string) => {
    const row = await prisma.knowledgeSpace.findUniqueOrThrow({ where: { id }, include: { members: true } })
    return {
      ...row,
      memberUserIds: row.members.flatMap((member) => member.userId ? [member.userId] : []),
      memberAgentIds: row.members.flatMap((member) => member.agentId ? [member.agentId] : []),
    }
  }
  const viewer = await viewerOf(guest)
  assert.equal(canReadSpace(await facts(inside.spaceId), viewer), true)
  assert.equal(canWriteSpace(await facts(inside.spaceId), viewer), true)
  for (const hidden of [outside, team.openDocs, team.closedDocs]) {
    assert.equal(canReadSpace(await facts(hidden.spaceId), viewer), false)
  }

  const mine = await ensureMyDocsSpace(prisma, { organizationId, projectId: inside.projectId, teamId, userId: guest })
  assert.equal(canReadSpace(await facts(mine.spaceId), await viewerOf(guest)), true)
  assert.equal(canWriteSpace(await facts(mine.spaceId), await viewerOf(guest)), true)

  const disclosure = await resolveDisclosureViewer(prisma, organizationId, guest, { teamId })
  assert.equal(disclosure.kind, 'user')
  const scopes = disclosure.kind === 'user' ? disclosure.scopes.map((row) => `${row.scopeType}:${row.scopeId}`) : []
  for (const own of [`project:${inside.projectId}`, `channel:${inside.channelId}`]) assert.ok(scopes.includes(own), own)
  for (const hidden of [`team:${teamId}`, `organization:${organizationId}`, `project:${outside.projectId}`,
    `channel:${outside.channelId}`, `channel:${team.general.channelId}`, `project:${team.anchorId}`]) {
    assert.ok(!scopes.includes(hidden), hidden)
  }
})
