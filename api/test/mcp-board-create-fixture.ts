import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { PrismaClient } from '@prisma/client'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { isAdminActor } from '@nessie/schemas'
import { createLivePersonDisplayResolver, isProjectAccessibleToUser } from '@nessie/team-admin'
import { seedTicketPublication } from '../../packages/team-admin/test/ticket-publication-db-fixture.js'
import { createRequestHelpers } from '../src/lib/request-helpers.js'
import { buildNessieMcpServer } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import {
  mintAgentAccessCredential, revokeAgentAccessCredential, verifyAgentAccessCredential,
} from '../src/services/mcp-agent/agent-credential.js'
import { admitAgentTeam } from '../src/services/mcp-agent/agent-teams.js'
import { getTask } from '../src/services/tasks.js'

type Args = Record<string, unknown>

export const boardCallFixture = (
  { prisma, org, project, user, team }: {
    prisma: PrismaClient; org: { id: string }; project: { id: string }; user: { id: string }; team: { id: string }
  },
  verified: Pick<McpToolContext, 'actorContext' | 'scopes'>,
) => {
  const input = { name: 'Release', projectId: project.id, idempotencyKey: randomUUID() }
  const fresh = () => ({ ...input, idempotencyKey: randomUUID() })
  const personDisplays = createLivePersonDisplayResolver()
  const published: unknown[] = []
  const context: McpToolContext = {
    auditRequest: { ipAddress: '192.0.2.1', userAgent: 'test-mcp-client' },
    actorContext: verified.actorContext, prisma, personDisplays, scopes: verified.scopes, cursorSecret: randomUUID(),
    encryptionKeyRing: { activeVersion: 'test', keys: { test: 'test-board-create' } },
    knowledge: null, spreadsheet: null, taskEventOrigin: { kind: 'token', keyId: 'test-board-create' },
    checkPolicy: async () => ({ allowed: true, reasonCode: 'ALLOWED' }),
    isProjectAccessibleToActor: (actor, id) => isProjectAccessibleToUser(prisma, {
      organizationId: org.id, userId: actor.actor.actorId, teamId: actor.tenant.teamId!,
      isOrganizationAdmin: isAdminActor(actor),
    }, id),
    searchableProjectIds: createRequestHelpers(prisma).searchableProjectIds,
    getTask: id => getTask(prisma, id, org.id, { accessibleProjectIds: [project.id], actorUserId: user.id,
      teamId: team.id }, user.id, undefined, personDisplays),
    realtime: { publishWs: async (_scope, event) => { published.push(event); return {} as never } },
  }
  const count = () => prisma.board.count({ where: { organizationId: org.id } })
  const receipts = () => prisma.boardCreationReceipt.findMany({ where: { organizationId: org.id } })
  const audits = () => prisma.auditLog.findMany({ where: { organizationId: org.id, action: 'board.created' } })
  return { prisma, project, input, fresh, context, published, count, receipts, audits }
}

export const boardCreationFixture = async (t: TestContext) => {
  const s = await seedTicketPublication()
  const { prisma, org, project, user, team } = s
  t.after(s.cleanup)
  // This fixture also seeds a publication trigger. Board journeys must never dispatch it.
  await prisma.agentTrigger.update({ where: { id: s.trigger.id }, data: { enabled: false } })
  await prisma.projectMember.create({ data: { projectId: team.projectId, userId: user.id, role: 'member' } })
  const { token, credential } = await mintAgentAccessCredential(prisma, {
    organizationId: org.id, projectId: team.projectId, teamId: team.id, userId: user.id,
    label: 'Board creation test', scopes: ['boards_read', 'boards_write'],
  })
  const verified = await verifyAgentAccessCredential(prisma, token)
  assert.ok(verified.ok)
  const callerFixture = boardCallFixture(s, verified)
  const { context } = callerFixture
  const home = { teamId: team.id, projectId: team.projectId, name: team.name, home: true }
  const server = buildNessieMcpServer({ teams: [home], scopes: context.scopes, contextIn: async () => {
    const current = await verifyAgentAccessCredential(prisma, token)
    if (!current.ok) return { code: current.code, error: current.message }
    const admitted = await admitAgentTeam(prisma, { base: current.actorContext, team: home })
    if (!admitted.ok) return { code: admitted.code, error: admitted.message }
    return { context: { ...context, actorContext: admitted.actorContext } }
  } })
  const client = new Client({ name: 'board-create', version: '1' })
  const [caller, service] = InMemoryTransport.createLinkedPair()
  t.after(async () => { await client.close(); await server.close() })
  await server.connect(service)
  await client.connect(caller)
  const call = (name: string, args: Args) => client.callTool({ name, arguments: args })
  const run = async <T>(runner: string, name: string, args: Args): Promise<T> => {
    const response = await call(runner, { name, arguments: args })
    assert.equal(response.isError, false, JSON.stringify(response))
    return JSON.parse((response.content as { text: string }[])[0].text) as T
  }
  return { ...s, ...callerFixture, project, call, run, credential,
    revoke: () => revokeAgentAccessCredential(prisma, { credentialId: credential.id, organizationId: org.id }) }
}

export const singleConnection = (t: TestContext) => {
  const url = new URL(process.env.DATABASE_URL!)
  url.searchParams.set('connection_limit', '1')
  const client = new PrismaClient({ datasourceUrl: url.href })
  t.after(() => client.$disconnect())
  return client
}

// Keep each contender on a known backend. Release the project lock only once
// Postgres shows the requested overlap, and always drain the pending calls.
export const contendForProjects = async (
  t: TestContext,
  f: { prisma: PrismaClient },
  projects: string[],
  run: (client: PrismaClient, index: number) => Promise<unknown>,
  waitFor: 'key' | 'project',
  whenBlocked?: () => Promise<void>,
) => {
  const ready = projects.map(() => Promise.withResolvers<void>())
  const clients = projects.map((_, i) => singleConnection(t).$extends({
    query: {
      async $executeRaw({ args, query }) {
        if (waitFor === 'key' && JSON.stringify(args).includes('pg_advisory_xact_lock')) ready[i].resolve()
        return query(args)
      },
      async $queryRaw({ args, query }) {
        const sql = JSON.stringify(args)
        if (waitFor === 'project' && sql.includes('FROM projects') && sql.includes('FOR UPDATE')) ready[i].resolve()
        return query(args)
      },
    },
  }) as unknown as PrismaClient)
  const pids = await Promise.all(clients.map(async client =>
    (await client.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`)[0].pid))
  assert.equal(new Set(pids).size, clients.length)
  const { pending, overlapped } = await f.prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM projects WHERE id = ANY(${projects}::uuid[]) FOR UPDATE`
    const pending = Promise.allSettled(clients.map(async (client, i) => {
      try { return await run(client, i) } finally { ready[i].resolve() }
    }))
    await Promise.all(ready.map(signal => signal.promise))
    const deadline = Date.now() + 2000
    while (Date.now() < deadline) {
      const locks = waitFor === 'key'
        ? await tx.$queryRaw<unknown[]>`
          SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND pid = ANY(${pids}::int[])
          GROUP BY classid, objid HAVING count(DISTINCT pid) = 2 AND bool_or(NOT granted)`
        : await tx.$queryRaw<unknown[]>`
          SELECT 1 FROM pg_stat_activity WHERE pid = ANY(${pids}::int[])
            AND cardinality(pg_blocking_pids(pid)) > 0 AND query LIKE '%FROM projects%FOR UPDATE%'
          HAVING count(*) = ${pids.length}`
      if (locks.length) {
        await whenBlocked?.()
        return { pending, overlapped: true }
      }
      await tx.$executeRaw`SELECT pg_stat_clear_snapshot()`
      await delay(10)
    }
    return { pending, overlapped: false }
  })
  const results = (await pending).map(result => {
    if (result.status === 'rejected') throw result.reason
    return result.value
  })
  assert.ok(overlapped, `expected contention on the ${waitFor} lock`)
  return results
}
