import assert from 'node:assert/strict'
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { deleteAgentTrigger } from '@nessie/team-admin'
import { forgejoTestRef, readRepositorySource, repositoryVerified, type RepositorySetup } from '@nessie/schemas'
import { receiveRepositoryDelivery } from '../../../api/src/services/repository-intake.js'
import { HostFailure, type HostRequest } from '../../src/repository-hooks/host.js'
import { openRepositorySession } from '../../src/repository-hooks/session.js'
import { connectRepository } from '../../src/run/pa-tools/repository-setup.js'
import { captureChatTriggerOrigin } from '../../src/run/pa-tools/own-trigger-scope.js'
import { resolveActingMember } from '../../src/run/pa-tools/access.js'
import { operatorContext, seedProjectOperatorWorld } from './project-operator-fixture.js'
import { runDatabaseTest } from './support.js'

const origin = 'https://nessie.example'
const head = 'a'.repeat(40)
type Hook = { id: number; active: boolean; events: string[]; config: { url: string; content_type: string } }

const fixture = async (t: TestContext, provider: RepositorySetup['provider'] = 'forgejo') => {
  const db = new PrismaClient()
  const world = await seedProjectOperatorWorld(db)
  t.after(async () => { await world.cleanup(); await db.$disconnect() })
  const { organizationId, projectId, teamId, engId: targetChannelId, ownerId, ctoId: agentId } = world
  const context = await operatorContext(db, world, ownerId)
  const scope = { projectId, teamId, targetChannelId, agentId,
    launchOrigin: captureChatTriggerOrigin(context, await resolveActingMember(context)) }
  const ticket = async () => (await db.task.create({ data: { projectId, organizationId, title: 'Verify' } })).id
  const setup: RepositorySetup = { action: 'connect', host: provider === 'github' ? 'github.com' : 'forge.example',
    provider, repository: 'demo/team', ticketId: await ticket(), pr: 7 }
  const hooks: Hook[] = []
  const host = { denied: false, timeout: false, late: undefined as Hook | undefined, creates: 0,
    base: 'main', ref: '', writes: 0, failWrite: false, denyReadback: false }
  const request: HostRequest = async (path, method, data) => {
    if (path === '/user') return { login: 'owner' }
    if (path === '/repos/demo/team') return { id: 23, full_name: setup.repository }
    if (path.endsWith('/pulls/' + setup.pr)) return { number: setup.pr, head: { sha: head },
      base: { ref: host.base, repo: { id: 23 } } }
    if (path.includes('/hooks?')) {
      if (host.denied && path.includes('per_page=50')) throw new HostFailure(403)
      return path.endsWith('page=2') ? [] : [...hooks]
    }
    if (path.includes('/tests?')) { host.ref = new URL(path, origin).searchParams.get('ref')!; return null }
    if (path.endsWith('/pings')) return null
    const index = hooks.findIndex(row => path.endsWith('/hooks/' + row.id))
    if (!method) return index < 0 ? [] : hooks[index]
    host.writes++
    if (host.failWrite) throw new HostFailure(403)
    if (method === 'DELETE') { hooks.splice(index, 1); return null }
    const { config, events } = data as Hook
    const row = { id: index === -1 ? 10 + ++host.creates : hooks[index]!.id,
      config: { url: config.url, content_type: config.content_type }, events, active: true,
      ...(provider === 'github' ? { name: 'web' } : { type: 'forgejo' }) }
    if (host.timeout) {
      host.late = row
      host.timeout = false
      host.denied = host.denyReadback
      throw new HostFailure(0)
    }
    if (index < 0) hooks.push(row)
    else hooks[index] = row
    return null
  }
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const computer = openRepositorySession(origin, ['https://' + setup.host + '/' + setup.repository],
    async () => request, () => now)
  const connect = (action: RepositorySetup['action'] = 'connect') =>
    connectRepository(db, scope, { ...setup, action }, computer, origin, async () => {})
  const read = async () => {
    const row = await db.agentTrigger.findFirstOrThrow({ where: { agentId, retiredAt: null } })
    return { row, source: readRepositorySource(row.config)! }
  }
  return { db, host, hooks, setup, connect, ticket, read, organizationId, teamId, ownerId,
    advance: (ms: number) => { now += ms } }
}

for (const provider of ['github', 'forgejo'] as const) {
  runDatabaseTest(provider + ' timeout and denied readback preserve the reservation through the grace period', async t => {
    const { host, hooks, connect, read, advance } = await fixture(t, provider)
    host.timeout = host.denyReadback = true
    await connect()
    const first = await read()
    host.denied = false
    advance(56_000)
    const pending = await connect()
    assert.equal(host.creates, 1)
    assert.match(pending, /pending reconciliation/i)
    const second = await read()
    assert.ok(first.source.pendingInstall && second.source.pendingInstall)
    assert.equal(second.source.pendingInstall.target, first.source.pendingInstall.target)
    assert.equal(second.source.pendingInstall.reconcileUntil, first.source.pendingInstall.reconcileUntil)
    assert.ok(first.row.signingSecret === second.row.signingSecret)
    assert.ok(!repositoryVerified(second.source))
    advance(31_000)
    host.denied = true
    assert.match(await connect(), /webhook read and write/)
    assert.deepEqual((await read()).source.pendingInstall, first.source.pendingInstall)
    host.denied = false
    hooks.push(host.late!, { ...host.late!, id: 87 })
    assert.match(await connect(), /Signed test pending/)
    assert.equal(host.creates, 1)
    assert.equal(hooks.length, 1)
    assert.equal((await read()).source.hookId, String(hooks[0]!.id))
  })
}

runDatabaseTest('a retry during grace never starts another POST that could outlive its readback', async t => {
  const { host, connect, read, advance } = await fixture(t)
  host.timeout = true
  await connect()
  const previous = (await read()).source
  advance(56_000)
  host.timeout = true
  await connect()
  assert.equal(host.creates, 1)
  assert.deepEqual((await read()).source.pendingInstall, previous.pendingInstall)
})

for (const recovery of ['archived proof', 'inactive sender', 'invalid owned hook']) {
  runDatabaseTest('repair escapes an interrupted rotation with ' + recovery, async t => {
    const { db, host, hooks, setup, connect, ticket, read, advance } = await fixture(t)
    await connect()
    host.failWrite = true
    await connect('rotate')
    host.failWrite = false
    advance(90_000)
    if (recovery === 'archived proof') {
      await db.task.update({ where: { id: setup.ticketId }, data: { archivedAt: new Date() } })
      setup.ticketId = await ticket()
      setup.pr++
      host.base = 'trunk'
    } else {
      if (recovery === 'inactive sender') hooks[0]!.active = false
      else Object.assign(hooks[0]!, { type: 'invalid', events: null })
      assert.match(await connect(), /needs repair/i)
      assert.ok(!repositoryVerified((await read()).source))
    }
    assert.match(await connect('repair'), /Signed test pending/)
    const { source } = await read()
    assert.equal(source.ticketId, setup.ticketId)
    assert.equal(source.base, host.base)
    assert.equal(source.pr, setup.pr)
    assert.equal(hooks.length, 1)
    assert.ok(hooks[0]!.active && hooks[0]!.events.includes('pull_request'))
  })
}

for (const race of [false, true]) {
  runDatabaseTest(race ? 'a challenge signed by the now confirmed key survives a commit race'
    : 'a retiring key with no confirmed callback cannot prove the new sender', async t => {
    const { db, host, read, connect } = await fixture(t)
    await connect()
    const { row, source } = await read()
    const confirmed = row.signingSecret!
    const pending = { ...source, ...(race ? {} : { callbackId: undefined }), setupUntil: Date.now() + 10_000,
      pendingInstall: { action: 'connect' as const, target: randomUUID() } }
    const stored = JSON.stringify({ confirmed, proposed: randomBytes(32).toString('hex'), target: pending.pendingInstall.target })
    if (!race) await db.agentTrigger.update({ where: { id: row.id },
      data: { signingSecret: stored, config: { repositorySource: pending } } })
    const body = { repository: { id: 23 }, before: head, after: head,
      ref: race ? host.ref : forgejoTestRef(source.generation, source.hookId) }
    const raw = Buffer.from(JSON.stringify(body))
    const response = await receiveRepositoryDelivery(db, row.id, pending, stored, {
      'x-forgejo-signature': createHmac('sha256', confirmed).update(raw).digest('hex'),
      'x-forgejo-event': 'push', 'x-forgejo-delivery': randomUUID(),
    }, raw, body)
    if (race) {
      assert.ok(!('error' in response))
      assert.ok(repositoryVerified((await read()).source))
    } else {
      assert.deepEqual(response, { error: 401 })
      assert.ok(!(await read()).source.proof)
    }
  })
}

runDatabaseTest('repository deletion retires only the selected team source and allows a new connection', async t => {
  const { db, read, host, connect, organizationId, ownerId, teamId } = await fixture(t)
  await connect()
  const { row } = await read()
  const scope = { organizationId, triggerId: row.id, viewerUserId: ownerId, teamId }
  const writes = host.writes
  assert.equal(await deleteAgentTrigger(db, { ...scope, teamId: randomUUID() }), false)
  assert.equal(await deleteAgentTrigger(db, scope), true)
  const removed = await db.agentTrigger.findUniqueOrThrow({ where: { id: row.id } })
  assert.ok(removed.retiredAt && !removed.managedSourceKey && !removed.signingSecret && !removed.enabled)
  assert.equal(host.writes, writes)
  await connect()
  assert.notEqual((await read()).row.id, row.id)
})
