import assert from 'node:assert/strict'
import test from 'node:test'
import { listExecutorIndex, listVisibleExecutors, updateExecutorSharing } from '../src/index.js'
import { leaseTestPrisma, seedLeaseWorld } from './lease-fixture.js'
import { executorViewerAccess, type ExecutorViewerAccessRow } from '../src/executor-viewer-access.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

test('a bound pairing owner never discloses a leftover local profile name', () => {
  const row: ExecutorViewerAccessRow = {
    pairingOwnerUserId: 'owner', scopeKind: 'private',
    pairingOwner: { id: 'owner', displayName: 'Retired profile copy', uoaSub: 'stable-subject' },
    privateAssignments: [{ role: 'use' }], teamAccess: null, projectAccess: [], project: null,
  }
  assert.deepEqual(executorViewerAccess(row, 'reader'), {
    kind: 'person', owner: { userId: 'owner', name: null },
  })
  assert.deepEqual(executorViewerAccess({ ...row, pairingOwner: { ...row.pairingOwner, uoaSub: null } }, 'reader'), {
    kind: 'person', owner: { userId: 'owner', name: 'Retired profile copy' },
  })
})

dbTest('each listed computer says how its reader reaches it, naming only what that reader may read', async () => {
  const prisma = leaseTestPrisma()
  const world = await seedLeaseWorld(prisma, { scope: 'private' })
  const team = await prisma.team.findFirstOrThrow({ where: { projectId: world.projectId } })
  try {
    await prisma.project.update({ where: { id: world.projectId }, data: { teamId: team.id, name: 'Website relaunch' } })
    await prisma.teamMember.createMany({ data: [
      { teamId: team.id, userId: world.adminId, role: 'owner' },
      { teamId: team.id, userId: world.holderId, role: 'admin' },
      { teamId: team.id, userId: world.memberId, role: 'member' },
    ] })
    const access = async (userId: string) => (await listExecutorIndex(prisma, world.contextFor(userId), {}))
      .data.find((executor) => executor.id === world.executorId)?.viewerAccess
    const change = (value: Parameters<typeof updateExecutorSharing>[2]['change']) => updateExecutorSharing(
      prisma, world.adminContext, { executorId: world.executorId, teamId: team.id, change: value },
    )
    const owner = await prisma.user.findUniqueOrThrow({ where: { id: world.adminId } })

    assert.deepEqual(await access(world.adminId), { kind: 'owner' })
    assert.deepEqual(await access(world.holderId), {
      kind: 'person', owner: { userId: world.adminId, name: owner.displayName },
    }, 'a person the owner named learns who shared it')
    assert.equal(await access(world.memberId), undefined, 'an unshared machine is not listed at all')

    await prisma.projectMember.create({ data: { projectId: world.projectId, userId: world.memberId, role: 'member' } })
    await change({ kind: 'project', projectId: world.projectId, enabled: true })
    const viaProject = { kind: 'project', projects: [{ projectId: world.projectId, name: 'Website relaunch' }] }
    assert.deepEqual(await access(world.memberId), viaProject)
    assert.deepEqual((await listVisibleExecutors(prisma, world.memberContext))
      .find((executor) => executor.id === world.executorId)?.viewerAccess, viaProject, 'both list reads agree')

    // A team administrator outside a protected project manages the machine
    // without being able to read which project it is shared with.
    await prisma.executorPrivateAssignment.deleteMany({
      where: { executorId: world.executorId, userId: world.holderId },
    })
    await prisma.project.update({ where: { id: world.projectId }, data: { visibility: 'protected' } })
    assert.deepEqual(await access(world.holderId), {
      kind: 'project', projects: [{ projectId: world.projectId, name: null }],
    })
    assert.deepEqual(await access(world.memberId), viaProject, 'a project member still reads its name')

    await change({ kind: 'team', enabled: true })
    assert.deepEqual(await access(world.memberId), { kind: 'team' }, 'the whole team is the nearer reason')
    assert.deepEqual(await access(world.adminId), { kind: 'owner' }, 'the owner stays the owner')
  } finally {
    await prisma.project.update({ where: { id: world.projectId }, data: { teamId: null } })
    await world.cleanup()
    await prisma.$disconnect()
  }
})
