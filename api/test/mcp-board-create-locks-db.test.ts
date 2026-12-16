import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { applyTeamInterface, createBoard, seedDefaultBoard } from '@nessie/team-admin'
import { nessieMcpTools } from '../src/mcp/server.js'
import { PROJECT_NOT_REACHABLE } from '../src/mcp/tools/boards.js'
import { changeChannelAccess } from '../src/services/channel-access-requests.js'
import { mintAgentAccessCredential, verifyAgentAccessCredential } from '../src/services/mcp-agent/agent-credential.js'
import { admitAgentTeam } from '../src/services/mcp-agent/agent-teams.js'
import { retireArchivedTeamAccess } from '../src/services/team-archive.js'
import { boardCreationFixture as fixture, contendForProjects, singleConnection } from './mcp-board-create-fixture.js'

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

const refuseWhileBlocked = async (t: TestContext, f: Fixture, change: () => Promise<unknown>) => {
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
    const f = await fixture(t)
    const { prisma, org, user, team, credential, context } = f
    const externalOrgId = randomUUID()
    const externalTeamId = randomUUID()
    const identity = { subject: randomUUID(), organizationId: externalOrgId, teamId: externalTeamId,
      tokenVersion: 1, assuranceCredentialId: randomUUID() }
    const home = { ...identity, teamId: randomUUID(), assuranceCredentialId: randomUUID() }
    const ids = [identity.assuranceCredentialId, home.assuranceCredentialId]
    t.after(async () => {
      await prisma.uoaAssuranceCredential.deleteMany({ where: { id: { in: ids } } })
      await prisma.$disconnect()
    })
    await prisma.organizationMember.deleteMany({ where: { organizationId: org.id, userId: user.id } })
    await prisma.teamMember.deleteMany({ where: { teamId: team.id, userId: user.id } })
    await prisma.user.update({ where: { id: user.id }, data: { uoaSub: identity.subject } })
    await prisma.organization.update({ where: { id: org.id }, data: { externalOrgId } })
    await prisma.team.update({ where: { id: team.id }, data: { externalOrgId, externalTeamId, name: null } })
    const homeTeam = await prisma.team.create({ data: {
      externalOrgId, externalTeamId: home.teamId, project: { create: { organizationId: org.id, name: 'Other' } },
    } })
    await prisma.uoaAssuranceCredential.createMany({ data: [identity, home].map(proof => ({
      id: proof.assuranceCredentialId, subject: proof.subject, tokenVersion: proof.tokenVersion,
      teamId: proof.teamId, organizationId: externalOrgId, assuranceId: randomUUID(),
      ciphertext: 'unused', authTag: 'unused', iv: 'unused', expiresAt: new Date(Date.now() + 60_000),
    })) })
    await prisma.agentAccessCredential.update({ where: { id: credential.id }, data: {
      teamId: homeTeam.id, projectId: homeTeam.projectId, uoaIdentity: home,
      teams: { create: { teamId: team.id, projectId: team.projectId, uoaIdentity: identity } },
    } })
    const admitted = await admitAgentTeam(prisma, { base: context.actorContext, team: {
      home: false, teamId: team.id, name: 'Selected', projectId: team.projectId, uoaIdentity: identity,
    } }, async () => ({ status: 'allowed', role: 'member', externalTeamIds: [externalTeamId] }))
    assert.ok(admitted.ok)
    context.actorContext = admitted.actorContext
    const created = await tool.run(context, f.fresh()) as Created
    assert.ok(created.board?.id)
    await refuseWhileBlocked(t, f, () => action === 'archive'
      ? retireArchivedTeamAccess(prisma, { externalOrgId, externalTeamId })
      : prisma.uoaAssuranceCredential.update({
        where: { id: identity.assuranceCredentialId }, data: { revokedAt: new Date() },
      }))
    const connection = await prisma.agentAccessCredential.findUniqueOrThrow({ where: { id: credential.id } })
    assert.equal(connection.revokedAt, null)
  })
}

// Pause the first writer inside its transaction. Observe the second backend
// waiting on that exact writer before allowing the first one to finish.
const overlap = async (t: TestContext, f: Fixture,
  first: (db: PrismaClient, pause: () => Promise<void>) => Promise<unknown>,
  second: (db: PrismaClient, signal: () => void) => Promise<unknown>) => {
  const a = singleConnection(t)
  const b = singleConnection(t)
  const pid = async (db: PrismaClient) => (await db.$queryRaw<{ id: number }[]>`SELECT pg_backend_pid() AS id`)[0].id
  const [holder, waiter] = await Promise.all([pid(a), pid(b)])
  const ready = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const attempted = Promise.withResolvers<void>()
  let observed = false
  const pending = Promise.allSettled([
    first(a, async () => {
      ready.resolve()
      await release.promise
    }).finally(ready.resolve),
    ready.promise.then(() => second(b, attempted.resolve)).finally(attempted.resolve),
  ])
  try {
    await attempted.promise
    const deadline = Date.now() + 2000
    do {
      const rows = await f.prisma.$queryRaw<unknown[]>`SELECT 1 WHERE ${holder}::int = ANY(pg_blocking_pids(${waiter}::int))`
      if (rows.length) { observed = true; break }
      await delay(10)
    } while (Date.now() < deadline)
  } finally {
    release.resolve()
    await pending
  }
  for (const result of await pending) if (result.status === 'rejected') throw result.reason
  assert.ok(observed, 'the second writer must wait on the first in PostgreSQL')
}

dbTest('channel approval waits for board creation before appending to the same audit chain', async t => {
  const f = await fixture(t)
  const { prisma, user, org, team, project } = f
  const requester = await prisma.user.create({ data: { email: `${randomUUID()}@example.test` } })
  t.after(async () => { await prisma.user.delete({ where: { id: requester.id } }); await prisma.$disconnect() })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: requester.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: requester.id } })
  const channel = await prisma.channel.create({ data: {
    organizationId: org.id, projectId: project.id, teamId: team.id, label: 'Requests', slug: randomUUID(),
    visibility: 'protected', members: { create: { userId: user.id } },
  } })
  const actor = (actorId: string) => AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId }, tenant: { organizationId: org.id, teamId: team.id },
    actionContext: { requestId: randomUUID() },
  })
  const request = await changeChannelAccess(prisma, actor(requester.id), channel.id)
  assert.ok(request?.message)
  const requestId = request.message.id
  await overlap(t, f, async (db, pause) => {
    const writer = db.$extends({ query: { boardCreationReceipt: {
      async create({ args, query }) {
        const receipt = await query(args)
        await pause()
        return receipt
      },
    } } }) as unknown as PrismaClient
    const created = await tool.run({ ...f.context, prisma: writer }, f.input) as Created
    assert.ok(created.board.id)
  }, async (db, signal) => {
    const approver = db.$extends({ query: { message: {
      async update({ args, query }) { signal(); return query(args) },
    } } }) as unknown as PrismaClient
    const result = await changeChannelAccess(approver, actor(user.id), channel.id, requestId)
    assert.ok(result?.message)
  })
  const chain = await prisma.auditLog.findMany({ where: { organizationId: org.id }, orderBy: { createdAt: 'asc' } })
  assert.deepEqual(chain.map(entry => entry.action), ['board.created', 'channel.member_added'])
  assert.equal(chain[1].prevHash, chain[0].entryHash)
  assert.deepEqual((await prisma.message.findUniqueOrThrow({ where: { id: requestId } })).metadata,
    { channelAccess: 'requestClosed' })
})

dbTest('repairing the family shopping list serializes its next position with a regular create', async t => {
  const f = await fixture(t)
  const { prisma, team, org, user } = f
  const home = { id: team.projectId, organizationId: org.id }
  await prisma.$transaction(tx => seedDefaultBoard(tx, home))
  // Nothing else in this repair should take a project lock by updating existing content.
  await prisma.board.updateMany({ where: { projectId: home.id }, data: { systemNameKey: null } })
  await prisma.channel.create({ data: { organizationId: org.id, teamId: team.id, projectId: home.id,
    visibility: 'public', label: 'general', slug: 'general', topic: 'Family' } })
  await overlap(t, f, async (db, pause) => {
    const repair = db.$extends({ query: { board: {
      async aggregate({ args, query }) {
        const last = await query(args)
        await pause()
        return last
      },
    } } })
    await repair.$transaction(tx => applyTeamInterface(tx, {
      teamId: team.id, teamInterface: 'family', updatedByUserId: user.id,
    }))
  }, async (db, signal) => {
    const writer = db.$extends({ query: {
      async $queryRaw({ args, query }) { if (JSON.stringify(args).includes('FOR UPDATE')) signal(); return query(args) },
    } }) as unknown as PrismaClient
    await createBoard(writer, home, { name: 'Regular', createdByUserId: user.id })
  })
  const rows = await prisma.board.findMany({ where: { projectId: home.id }, orderBy: { position: 'asc' } })
  assert.deepEqual(rows.map(row => row.position), [0, 1, 2])
  assert.deepEqual(rows.slice(1).map(row => row.name), ['Shopping', 'Regular'])
})
