import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { prepareActorHumanAuthority } from '@nessie/runtime'
import { prepareProjectRecipientAdmission } from '../src/project-recipient-admission.js'
import { TeamMembershipSnapshotError } from '../src/team-membership-snapshot.js'
import { seedBoardSourceAuthority } from './board-source-authority-fixture.js'
import { createProjectTask } from '../src/project-tasks.js'
import { assignProjectTask } from '../src/project-task-assignment.js'
import { updateProjectTask } from '../src/project-task-update.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('bound recipients come from the exact live team, without local membership copies', async t => {
  const s = await seedBoardSourceAuthority()
  t.after(s.cleanup)
  const oldEnvironment = Object.fromEntries(Object.keys(s.rosterEnvironment).map(key => [key, process.env[key]]))
  Object.assign(process.env, s.rosterEnvironment)
  t.after(() => { for (const [key, value] of Object.entries(oldEnvironment)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  } })
  const member = await s.prisma.user.create({ data: { uoaSub: randomUUID() } })
  const stale = await s.prisma.user.create({ data: { uoaSub: randomUUID() } })
  // The source fixture disconnects its client during cleanup; own these rows separately.
  t.after(async () => {
    const cleanup = new PrismaClient()
    try { await cleanup.user.deleteMany({ where: { id: { in: [member.id, stale.id] } } }) }
    finally { await cleanup.$disconnect() }
  })
  await s.prisma.organizationMember.create({ data: { organizationId: s.org.id, userId: stale.id } })
  let unavailable = false
  const transport = { resolveHost: s.rosterTransport.resolveHost, fetchImpl: async (url: URL) => {
    assert.ok(url.pathname.includes(s.team.externalTeamId!))
    if (unavailable) return new Response('{}', { status: 503 })
    return new Response(JSON.stringify({ data: [s.user, member].map(user => ({ subject: user.uoaSub,
      orgRole: 'member', role: 'member', teamRole: 'member', status: 'ACTIVE', identity: {} })),
    meta: { hasMore: false } }))
  } }
  const prepared = await prepareActorHumanAuthority(s.humanAuthority, s.actor)
  const input = { organizationId: s.org.id, projectId: s.project.id, actorContext: prepared.actorContext! }
  const receipt = await prepareProjectRecipientAdmission(s.prisma, input, transport)
  const users = await s.prisma.$transaction(tx => receipt.consume(tx))
  assert.equal(users.has(member.id), true)
  assert.equal(users.has(stale.id), false, 'an old local active membership grants no recipient admission')
  assert.equal(await s.prisma.teamMember.count({ where: { teamId: s.team.id } }), 0)
  assert.equal(await s.prisma.organizationMember.count({ where: { organizationId: s.org.id, userId: member.id } }), 0)
  const sibling = await s.addTeam()
  await assert.rejects(prepareProjectRecipientAdmission(s.prisma,
    { ...input, projectId: sibling.team.projectId }, transport), TeamMembershipSnapshotError)
  await assert.rejects(prepareProjectRecipientAdmission(s.prisma,
    { ...input, projectId: null, teamId: sibling.team.id }, transport), TeamMembershipSnapshotError)
  unavailable = true
  await assert.rejects(prepareProjectRecipientAdmission(s.prisma, input, transport),
    error => error instanceof TeamMembershipSnapshotError && error.status === 'unavailable')
  await s.prisma.uoaAssuranceCredential.update({ where: { id: s.identity.assuranceCredentialId },
    data: { revokedAt: new Date() } })
  await assert.rejects(s.prisma.$transaction(tx => receipt.consume(tx)), TeamMembershipSnapshotError)
})

databaseTest('unbound recipients require active local membership in the selected team', async t => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: 'Local recipient fixture' } })
  const users = await Promise.all([0, 1, 2].map(() => prisma.user.create({ data: {} })))
  const [active, stale, other] = users
  t.after(async () => {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: users.map(user => user.id) } } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Local project' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Local team' } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  for (const user of users) await prisma.organizationMember.create({ data: {
    organizationId: org.id, userId: user.id, deactivatedAt: user.id === stale!.id ? new Date() : null } })
  for (const user of [active!, stale!]) await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: active!.id },
    tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: randomUUID() } })
  const receipt = await prepareProjectRecipientAdmission(prisma,
    { organizationId: org.id, projectId: project.id, actorContext: actor })
  assert.deepEqual(await prisma.$transaction(tx => receipt.consume(tx)), new Set([active!.id]))
  const input = { organizationId: org.id, projectId: project.id, actorContext: actor,
    title: 'Recipient test', createdByUserId: active!.id }
  assert.deepEqual(await createProjectTask(prisma, { ...input, assigneeUserId: other!.id }),
    { error: 'ASSIGNEE_NOT_MEMBER' })
  assert.deepEqual(await createProjectTask(prisma, { ...input, ownerUserId: stale!.id }),
    { error: 'OWNER_NOT_MEMBER' })
  const created = await createProjectTask(prisma, { ...input, assigneeUserId: active!.id })
  assert.ok(!('error' in created))
  const writeBack = { apply: async () => { assert.fail('Invalid recipient reached provider write-back') } }
  assert.deepEqual(await assignProjectTask(prisma, { taskId: created.id, organizationId: org.id,
    actorContext: actor, assigneeUserId: stale!.id }, writeBack), { error: 'ASSIGNEE_NOT_MEMBER' })
  const field = await prisma.taskFieldDefinition.create({ data: { projectId: project.id,
    organizationId: org.id, name: 'Reviewer', type: 'user', position: 0 } })
  const invalid = await updateProjectTask(prisma, { taskId: created.id, organizationId: org.id,
    actorContext: actor, fields: { title: 'Must not reach provider', fieldValues: { [field.id]: other!.id } } }, writeBack)
  assert.ok('error' in invalid && invalid.error === 'FIELD_VALUE_INVALID')
  assert.deepEqual((await prisma.task.findUniqueOrThrow({ where: { id: created.id } })).fieldValues, {})
  await prisma.teamMember.delete({ where: { teamId_userId: { teamId: team.id, userId: active!.id } } })
  assert.equal((await prisma.$transaction(tx => receipt.consume(tx))).size, 0)
})
