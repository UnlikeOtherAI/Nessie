import assert from 'node:assert/strict'
import { createHmac, generateKeyPairSync, privateDecrypt, randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { readRepositorySource, repositoryVerified, type RepositorySetup } from '@nessie/schemas'
import { loadConfig } from '@nessie/config'
import { registerRawBodyJsonParser } from '../../../api/src/lib/raw-body-json-parser.js'
import { registerTriggerIntakeRoutes } from '../../../api/src/routes/trigger-intake.js'
import type { RouteDeps } from '../../../api/src/routes/types.js'
import { pauseAgentTrigger, resumeAgentTrigger } from '../../../api/src/services/trigger-crud.js'
import { dispatchAgentTrigger } from '../../../api/src/services/trigger-dispatch.js'
import { listTriggerDeliveryHistory } from '../../../api/src/services/trigger-history.js'
import { runAgentTriggerCreateTool } from '../../src/run/pa-tools/provisioning.js'
import { runAgentTriggerListTool, runAgentTriggerUpdateTool } from '../../src/run/pa-tools/agent-lifecycle.js'
import { operatorContext, seedProjectOperatorWorld } from './project-operator-fixture.js'
import { inspect, install } from '../../src/repository-hooks/sender.js'
import type { HostRequest } from '../../src/repository-hooks/host.js'
import type { RepositoryComputer } from '../../src/run/repository-computer.js'
import { runDatabaseTest } from './support.js'

for (const provider of ['github', 'forgejo'] as const) {
  runDatabaseTest(provider + ' reconciles both ends, proves a project ticket and queues only bounded live events', async t => {
    const db = new PrismaClient()
    const app = Fastify()
    const world = await seedProjectOperatorWorld(db)
    const { organizationId, projectId, teamId, engId: targetChannelId, ownerId: userId, ctoId: agentId } = world
    t.after(async () => {
      await app.close()
      await world.cleanup()
      await db.$disconnect()
    })
    const { id: ticketId } = await db.task.create({ data: { organizationId, projectId, title: 'Proof' } })
    const context = await operatorContext(db, world, userId)
    const github = provider === 'github'
    const setup: RepositorySetup = { provider, host: github ? 'github.com' : 'forge.example', repository: 'demo/team',
      pr: 7, ticketId, action: 'connect' }
    const origin = 'https://nessie.example'
    registerRawBodyJsonParser(app)
    registerTriggerIntakeRoutes(app, { prisma: db, isJsonContentType: () => true } as unknown as RouteDeps)
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const other = { id: 10, name: 'web', type: 'forgejo', config: { url: 'https://other.example' }, active: true, events: ['push'] }
    const hooks: unknown[] = [structuredClone(other)]
    let secret = ''
    let writes = 0
    let hookId = 11
    const request: HostRequest = async (path, method, body) => {
      if (path === '/user') return { login: 'owner' }
      if (path === '/repos/demo/team') return { id: 23, full_name: setup.repository }
      if (path.endsWith('/pulls/7')) return { number: 7, base: { ref: 'main', repo: { id: 23 } }, head: { sha: 'a'.repeat(40) } }
      if (path.includes('/hooks?')) return path.includes('page=2') ? [] : hooks
      if (path.endsWith('/pings') || path.endsWith('/tests')) return null
      if (path.endsWith('/hooks/' + hookId) && !method) return hooks[1]
      if (method === 'DELETE') {
        assert.ok(!github && path.endsWith('/hooks/' + hookId))
        hooks.splice(1, 1)
        hookId++
        throw new Error('Lost response after hook removal')
      }
      if (method && body) {
        const input = body as { config: { secret: string; url: string }; events: string[] }
        secret = input.config.secret
        writes++
        if (method === 'PATCH') assert.ok(github && path.endsWith('/hooks/11'))
        else assert.equal(hooks.length, 1)
        hooks[1] = { id: hookId, type: 'forgejo', name: 'web', active: true, events: input.events,
          config: { url: input.config.url, content_type: 'json' } }
        if (writes === 1) throw new Error('Lost response after create')
      }
      return []
    }
    let loseReply = true
    const computer: RepositoryComputer = async ({ setup, sender }) => {
      if (!sender) return { kind: 'inspected', identity: await inspect(request, setup),
        publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString() }
      const url = origin + '/api/triggers/' + sender.triggerId + '/webhook'
      const bytes = privateDecrypt({ key: privateKey, oaepLabel: Buffer.from(url), oaepHash: 'sha256' },
        Buffer.from(sender.sealed, 'base64'))
      const result = await install(request, setup, sender, url, bytes.toString())
      if (loseReply) { loseReply = false; throw new Error('Lost Computer reply') }
      return result
    }
    const chat = {
      ...context,
      personalInferenceConfig: loadConfig({ argv: [], env: { NESSIE_API_PUBLIC_URL: origin } }),
      devCodingToolset: { repositorySetup: computer } as NonNullable<typeof context.devCodingToolset>,
    }
    const connect = async (action: RepositorySetup['action'] = 'connect', channel = targetChannelId) =>
      (await runAgentTriggerCreateTool(chat, {
        type: 'webhook', agentId, targetChannelId: channel, config: { repository: { ...setup, action } },
      })).outputPreview
    await assert.rejects(connect('connect', world.elsewhereId))
    assert.equal(writes, 0)
    await assert.rejects(runAgentTriggerCreateTool({ ...chat, devCodingToolset: undefined }, {
      agentId, type: 'webhook', targetChannelId, config: { repository: setup },
    }), /Computer owner to reconnect/)
    const board = await db.board.findUniqueOrThrow({ where: { id: world.boardId } })
    const first = await connect()
    assert.ok(secret && !first.includes(secret))
    assert.match(first, /Repeat connect/)
    const second = await connect()
    assert.ok(!second.includes(secret))
    assert.equal(writes, 1)
    assert.equal(await db.agentTrigger.count({ where: { agentId } }), 1)
    const read = () => db.agentTrigger.findFirstOrThrow({ where: { agentId } })
    const { id: triggerId } = await read()
    const access = { organizationId, triggerId, viewerUserId: userId, teamId }
    const update = async (enabled: boolean) => {
      await runAgentTriggerUpdateTool(chat, { triggerId, enabled })
      return read()
    }
    assert.equal((await read()).enabled, false)
    await assert.rejects(update(true))
    await assert.rejects(resumeAgentTrigger(db, access))
    const send = async (delivery: string, options: {
      key?: string; repo?: number; event?: string; extra?: string; number?: number; alias?: boolean } = {}) => {
      const event = options.event ?? (github ? 'pull_request_review' : 'pull_request_approved')
      const head = 'a'.repeat(40)
      const number = options.number ?? 7
      const payload = event === 'ping' || event === 'push' ? {}
        : event === 'issue_comment' ? { issue: { number, pull_request: {} }, comment: { id: 8, body: 'do not store' } }
        : event === 'check_run' ? { check_run: { id: 9, head_sha: head } }
        : event === 'workflow_run_success' ? { workflow_run: { id: 11, head_sha: head } }
        : { pull_request: { number, head: { sha: head }, base: { ref: 'main' }, body: 'do not store' } }
      const raw = JSON.stringify({ repository: { id: options.repo ?? 23 }, ...payload }, null, 2)
      const mac = createHmac('sha256', options.key ?? secret).update(raw).digest('hex')
      const family = options.alias ? 'gitea' : provider
      return app.inject({ method: 'POST', url: '/api/triggers/' + triggerId + '/webhook', payload: raw + (options.extra ?? ''),
        headers: { 'content-type': 'application/json', 'x-nessie-signature': mac,
          [github ? 'x-hub-signature-256' : 'x-' + family + '-signature']: github ? 'sha256=' + mac : mac,
          ['x-' + family + '-delivery']: delivery, ['x-' + family + '-event']: event } })
    }
    const delivery = randomUUID()
    assert.equal((await send(delivery, { key: randomUUID() })).statusCode, 401)
    assert.equal((await send(delivery, { extra: ' ' })).statusCode, 401)
    assert.equal((await send(delivery, { repo: 42 })).statusCode, 403)
    const responses = await Promise.all([send(delivery), send(delivery)])
    assert.deepEqual(responses.map(r => r.statusCode), [202, 202])
    assert.deepEqual(responses.map(r => r.json().data.existing).sort(), [false, true])
    const source = readRepositorySource((await read()).config)!
    assert.ok(repositoryVerified(source))
    assert.deepEqual(source.observed, ['reviews'])
    const list = await runAgentTriggerListTool(chat, { agentId })
    assert.ok(!list.outputPreview.includes(secret))
    assert.match(list.outputPreview, /Signed delivery verified/)
    assert.ok(list.outputPreview.includes('/admin/automations/triggers/' + triggerId))
    assert.ok(list.outputPreview.includes('/projects/' + projectId + '/board?task=' + ticketId))
    const history = await listTriggerDeliveryHistory(db, access, {})
    assert.equal(history?.data.length, 1)
    assert.equal(await listTriggerDeliveryHistory(db, { ...access, teamId: randomUUID() }, {}), null)
    assert.equal((await send(randomUUID(), { number: 8, event: 'pull_request_comment' })).statusCode, 202)
    assert.deepEqual(readRepositorySource((await read()).config)?.observed, ['reviews'])
    assert.equal((await send(randomUUID(), { alias: !github, event: 'issue_comment' })).statusCode, 202)
    assert.equal((await send(randomUUID(), { event: github ? 'check_run' : 'workflow_run_success' })).statusCode, 202)
    assert.deepEqual(readRepositorySource((await read()).config)?.observed, ['reviews', 'comments', 'checks'])
    assert.equal((await update(true))?.enabled, true)
    assert.equal((await dispatchAgentTrigger(db, { triggerId, source: 'manual' })).kind, 'rejected')
    assert.equal((await send(randomUUID(), { event: github ? 'ping' : 'push' })).statusCode, 202)
    assert.equal((await send(randomUUID())).statusCode, 202)
    const rows = await db.agentTriggerDelivery.findMany({ where: { triggerId } })
    const proof = rows.find(row => row.dedupeKey === 'repository:' + delivery)
    assert.equal((proof?.payload as { proofTicketId: string }).proofTicketId, ticketId)
    assert.equal(rows.filter(row => row.status === 'pending').length, 1)
    assert.equal(rows.filter(row => row.status === 'delivered').length, 5)
    assert.ok(rows.every(row => row.historyAudience === 'team' && !JSON.stringify(row).includes('do not store')))
    assert.equal(await db.run.count({ where: { triggerId } }), 0)
    assert.equal(await db.queueJob.count({ where: { payload: { path: ['triggerId'], equals: triggerId } } }), 0)
    assert.equal((await pauseAgentTrigger(db, access))?.enabled, false)
    assert.equal((await resumeAgentTrigger(db, access))?.enabled, true)
    await update(false)
    assert.equal((await send(randomUUID())).statusCode, 409)
    const old = secret
    await connect('rotate')
    assert.ok(secret !== old)
    assert.equal((await send(randomUUID(), { key: old })).statusCode, 401)
    await assert.rejects(update(true))
    assert.equal((await send(randomUUID(), { event: github ? 'ping' : 'push' })).statusCode, 202)
    assert.equal((await update(true))?.enabled, true)
    await connect('repair')
    await assert.rejects(update(true))
    await db.task.update({ where: { id: ticketId }, data: { archivedAt: new Date() } })
    assert.equal((await send(randomUUID())).statusCode, 409)
    const replacement = await db.task.create({ data: { organizationId, projectId, title: 'Replacement' } })
    setup.ticketId = replacement.id
    await assert.rejects(connect())
    await connect('repair')
    assert.equal((await send(randomUUID())).statusCode, 202)
    assert.equal(readRepositorySource((await read()).config)?.ticketId, replacement.id)
    assert.equal(hookId, github ? 11 : 14)
    assert.deepEqual(await db.board.findUnique({ where: { id: world.boardId } }), board)
    assert.deepEqual(hooks[0], other)
    assert.equal(hooks.length, 2)
  })
}
