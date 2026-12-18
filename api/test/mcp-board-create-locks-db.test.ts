import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { createBoard } from '@nessie/team-admin'
import { nessieMcpTools } from '../src/mcp/server.js'
import { PROJECT_NOT_REACHABLE } from '../src/mcp/tools/boards.js'
import { mintAgentAccessCredential, verifyAgentAccessCredential } from '../src/services/mcp-agent/agent-credential.js'
import { admitAgentTeam } from '../src/services/mcp-agent/agent-teams.js'
import { retireArchivedTeamAccess } from '../src/services/team-archive.js'
import { boardCallFixture, boardCreationFixture as fixture, contendForProjects } from './mcp-board-create-fixture.js'
import { mcpUoaFixture } from './support/mcp-uoa-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const name = 'nessie_board_create'
const tool = nessieMcpTools().find(t => t.name === name)!
const write = 'nessie_tool_run_write'
type Created = { board: { id: string } }
type Fixture = Awaited<ReturnType<typeof fixture>>

// Hold both target rows until PostgreSQL shows the two connections contending
// on one advisory lock. A project lock alone cannot meet this barrier.
const race = async (t: TestContext, f: Fixture, secondProject: string) => {
  const projects = [f.project.id, secondProject]
  const results = await contendForProjects(t, f, projects, (prisma, i) => tool.run(
    { ...f.context, prisma }, { ...f.input, projectId: projects[i] },
  ), 'key') as (Created | { error: string })[]
  assert.equal(await f.count(), 2)
  const receipts = await f.receipts()
  assert.equal(receipts.length, 1)
  const audits = await f.audits()
  assert.equal(audits.length, 1)
  const [audit] = audits
  assert.equal(audit.resourceId, receipts[0].boardId)
  assert.equal(audit.actorId, f.user.id)
  assert.equal(audit.teamId, f.team.id)
  assert.equal(audit.ipAddress, f.context.auditRequest?.ipAddress)
  assert.equal(audit.userAgent, f.context.auditRequest?.userAgent)
  assert.deepEqual(audit.metadata, { agentCredentialId: f.credential.id, via: 'mcp_agent_credential' })
  const winner = results.findIndex(result => 'board' in result && result.board.id === audit.resourceId)
  assert.ok(winner >= 0)
  assert.equal(audit.projectId, projects[winner])
  return results
}

dbTest('identical overlapping calls commit one board, receipt and audit, and both repaint', async t => {
  const f = await fixture(t)
  const [a, b] = await race(t, f, f.project.id)
  assert.deepEqual(a, b)
  assert.equal(f.published.length, 2)
})

dbTest('overlapping calls for two writable projects return one board and one key conflict', async t => {
  const f = await fixture(t)
  const results = await race(t, f, f.team.projectId)
  assert.deepEqual(results.filter(result => 'error' in result), [
    { error: 'This idempotency key is already in use. Choose a new UUID for a new board.' },
  ])
  assert.equal(f.published.length, 1)
})

dbTest('REST and MCP creates wait on the same project and append distinct positions', async t => {
  const f = await fixture(t)
  const { project, context, input } = f
  const [rest, mcp] = await contendForProjects(t, f, [project.id, project.id], (prisma, i) => i
    ? tool.run({ ...context, prisma }, input)
    : createBoard(prisma, project, { name: 'From REST', createdByUserId: f.user.id }), 'project')
  assert.ok(rest && typeof rest === 'object' && 'id' in rest)
  assert.ok(mcp && typeof mcp === 'object' && 'board' in mcp)
  const rows = await f.prisma.board.findMany({ where: { projectId: project.id }, orderBy: { position: 'asc' } })
  assert.deepEqual(rows.map(row => row.position), [0, 1, 2])
  assert.equal((await f.receipts()).length, 1)
})

dbTest('revoking the credential while a write waits for the project prevents creation', async t => {
  const f = await fixture(t)
  const [response] = await contendForProjects(t, f, [f.project.id], prisma => {
    f.context.prisma = prisma
    return f.call(write, { name, arguments: f.input })
  }, 'project', async () => { assert.ok(await f.revoke()) })
  assert.match(JSON.stringify(response), /Project not found/)
  assert.equal(await f.count(), 1)
  assert.deepEqual(await f.receipts(), [])
  assert.deepEqual(await f.audits(), [])
  assert.deepEqual(f.published, [])
})

const refuseWhileBlocked = async (
  t: TestContext, f: ReturnType<typeof boardCallFixture>, change: () => Promise<unknown>,
) => {
  const before = await f.count()
  const receipts = await f.receipts()
  const audits = await f.audits()
  const published = [...f.published]
  const [result] = await contendForProjects(t, f, [f.project.id],
    prisma => tool.run({ ...f.context, prisma }, f.input), 'project', async () => { await change() })
  assert.deepEqual(result, { error: PROJECT_NOT_REACHABLE })
  assert.equal(await f.count(), before)
  assert.deepEqual(await f.receipts(), receipts)
  assert.deepEqual(await f.audits(), audits)
  assert.deepEqual(f.published, published)
}

dbTest('blocking the selected organisation during the project wait prevents creation', async t => {
  const f = await fixture(t)
  // A destination admin can block a visiting connection without revoking its home grant.
  const { prisma, user, team } = f
  const home = await prisma.organization.create({ data: { name: 'Approving organisation' } })
  t.after(async () => { await prisma.organization.delete({ where: { id: home.id } }); await prisma.$disconnect() })
  await prisma.organizationMember.create({ data: { organizationId: home.id, userId: user.id } })
  const project = await prisma.project.create({ data: { organizationId: home.id, name: 'Home' } })
  const origin = await prisma.team.create({ data: { projectId: project.id, name: 'Home' } })
  const { token, credential } = await mintAgentAccessCredential(prisma, {
    organizationId: home.id, userId: user.id, teamId: origin.id, projectId: project.id,
    allTeams: true, scopes: ['boards_write'], label: 'All teams',
  })
  const verified = await verifyAgentAccessCredential(prisma, token)
  assert.ok(verified.ok)
  const admitted = await admitAgentTeam(prisma, { base: verified.actorContext, team: {
    home: false, name: 'Selected', teamId: team.id, projectId: team.projectId,
  } })
  assert.ok(admitted.ok)
  f.context.actorContext = admitted.actorContext
  assert.ok((await tool.run(f.context, f.fresh()) as Created).board.id)
  await refuseWhileBlocked(t, f, () => prisma.agentAccessCredential.update({
    where: { id: credential.id }, data: { blockedOrgIds: { push: f.org.id } },
  }))
})

dbTest('narrowing the active OAuth scopes during the project wait prevents creation', async t => {
  const f = await fixture(t)
  await refuseWhileBlocked(t, f, () => f.prisma.agentAccessCredential.update({
    where: { id: f.credential.id }, data: { accessScopes: ['boards_read'] },
  }))
})

dbTest('a forced sign-out during the project wait prevents creation', async t => {
  const f = await fixture(t)
  await refuseWhileBlocked(t, f, () => f.prisma.user.update({
    where: { id: f.user.id }, data: { tokenVersion: { increment: 1 } },
  }))
})

dbTest('deactivating the local membership during the project wait prevents creation', async t => {
  const f = await fixture(t)
  await refuseWhileBlocked(t, f, () => f.prisma.organizationMember.updateMany({
    where: { organizationId: f.org.id, userId: f.user.id }, data: { deactivatedAt: new Date() },
  }))
})

dbTest('demotion during the project wait removes access to a project outside the member list', async t => {
  const f = await fixture(t)
  const where = { organizationId: f.org.id, userId: f.user.id }
  await f.prisma.organizationMember.updateMany({ where, data: { role: 'admin' } })
  await f.prisma.projectMember.deleteMany({ where: { projectId: f.project.id, userId: f.user.id } })
  f.context.actorContext.actor.roles = ['admin']
  await refuseWhileBlocked(t, f, () => f.prisma.organizationMember.updateMany({ where, data: { role: 'member' } }))
})

dbTest('leaving the selected team during the project wait prevents creation', async t => {
  const f = await fixture(t)
  await refuseWhileBlocked(t, f, () => f.prisma.teamMember.deleteMany({
    where: { teamId: f.team.id, userId: f.user.id },
  }))
})

dbTest('losing the admitted project membership during the wait prevents creation in a sibling project', async t => {
  const f = await fixture(t)
  await refuseWhileBlocked(t, f, () => f.prisma.projectMember.deleteMany({
    where: { projectId: f.team.projectId, userId: f.user.id },
  }))
})

// The selected team's proof is independent of the credential's home proof.
// Archiving it must deny the write even when the connection itself stays live.
for (const action of ['archive', 'revoke'] as const) {
  dbTest(`selected UOA team proof withdrawal during the project wait prevents creation (${action})`, async t => {
    const home = await mcpUoaFixture(t)
    const { prisma, org, user } = home
    const { token, credential } = await mintAgentAccessCredential(prisma, {
      ...home.input, scopes: ['boards_write'],
    }, home.authorize)
    const verified = await verifyAgentAccessCredential(prisma, token, home.authorize)
    assert.ok(verified.ok)
    const externalOrgId = home.identity.organizationId
    const externalTeamId = randomUUID()
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Selected' } })
    const team = await prisma.team.create({ data: { externalOrgId, externalTeamId, projectId: project.id } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    const proof = await prisma.uoaAssuranceCredential.create({ data: {
      ...home.proof, id: randomUUID(), assuranceId: randomUUID(), teamId: externalTeamId,
    } })
    t.after(async () => {
      await prisma.uoaAssuranceCredential.delete({ where: { id: proof.id } })
      await prisma.$disconnect()
    })
    const identity = { ...home.identity, teamId: externalTeamId, assuranceCredentialId: proof.id }
    await prisma.agentAccessCredentialTeam.create({ data: {
      credentialId: credential.id, teamId: team.id, projectId: project.id, uoaIdentity: identity,
    } })
    const admitted = await admitAgentTeam(prisma, { base: verified.actorContext, team: {
      home: false, teamId: team.id, name: 'Selected', projectId: project.id, uoaIdentity: identity,
    } }, async () => ({ status: 'allowed', role: 'admin', externalTeamIds: [externalTeamId],
      teamRoles: { [externalTeamId]: 'admin' } }))
    assert.ok(admitted.ok)
    const f = boardCallFixture({ prisma, org, user, project, team }, {
      actorContext: admitted.actorContext, scopes: verified.scopes,
    })
    assert.ok((await tool.run(f.context, f.fresh()) as Created).board.id)
    await refuseWhileBlocked(t, f, () => action === 'archive'
      ? retireArchivedTeamAccess(prisma, { externalOrgId, externalTeamId })
      : prisma.uoaAssuranceCredential.update({
        where: { id: identity.assuranceCredentialId }, data: { revokedAt: new Date() },
      }))
    const connection = await prisma.agentAccessCredential.findUniqueOrThrow({ where: { id: credential.id } })
    assert.equal(connection.revokedAt, null)
  })
}
