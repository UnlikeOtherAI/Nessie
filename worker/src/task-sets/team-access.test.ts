import assert from 'node:assert/strict'
import test from 'node:test'
import { parseTeamId } from '@nessie/schemas'
import { getTaskSetForActor, listTaskSetsForActor, updateTaskSetItemForActor } from '@nessie/team-admin'
import { seedTaskSetRecoveryFixture } from './recovery-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('one owner sees and edits manual jobs only in their selected team', async (t) => {
  const { prisma, actor, create, organization, user, team } = await seedTaskSetRecoveryFixture(t)
  const projectB = await prisma.project.create({ data: { name: 'Second project', organizationId: organization.id } })
  const teamB = await prisma.team.create({ data: { name: 'Second team', projectId: projectB.id } })
  await prisma.teamMember.createMany({ data: [team.id, teamB.id].map((teamId) => ({ teamId, userId: user.id })) })
  const other = { ...actor, tenant: { ...actor.tenant, teamId: parseTeamId(teamB.id) } }
  const original = await create()
  const legacy = await create()
  const unknown = await create()
  const second = await create()
  const userBasis = { classified: true, basisScopes: [{ scopeType: 'user', scopeId: user.id }], disclosureSources: [] }
  await prisma.taskSet.updateMany({ where: { id: { in: [original.id, legacy.id, unknown.id, second.id] } },
    data: { status: 'draft', disclosure: userBasis } })
  await prisma.taskSet.update({ where: { id: legacy.id }, data: { launchOrigin: {}, legacyTeamId: team.id } })
  await prisma.taskSet.update({ where: { id: unknown.id }, data: { launchOrigin: {} } })
  await prisma.taskSet.update({ where: { id: second.id }, data: { launchOrigin: { tenant: other.tenant } } })
  for (const [viewer, expected] of [[actor, [original.id, legacy.id]], [other, [second.id]]] as const) {
    const first = await listTaskSetsForActor(prisma, viewer, { limit: 1 })
    const rest = first.meta.nextCursor
      ? await listTaskSetsForActor(prisma, viewer, { limit: 1, cursor: first.meta.nextCursor })
      : { data: [] }
    assert.deepEqual([...first.data, ...rest.data].map((row) => row.id).sort(), [...expected].sort())
    await assert.rejects(getTaskSetForActor(prisma, viewer, unknown.id), /not found/i)
  }
  const item = await prisma.taskSetItem.findFirstOrThrow({ where: { taskSetId: original.id } })
  await assert.rejects(updateTaskSetItemForActor(prisma, other, original.id, item.id, { prompt: 'wrong team' }), /not found/i)
  assert.equal((await updateTaskSetItemForActor(prisma, actor, original.id, item.id, { prompt: 'owner edit' })).prompt, 'owner edit')
})
