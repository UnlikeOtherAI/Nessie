import assert from 'node:assert/strict'
import { createHmac, generateKeyPairSync, privateDecrypt, randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { forgejoTestRef, readRepositorySource, repositoryVerified, type RepositorySetup } from '@nessie/schemas'
import { loadConfig } from '@nessie/config'
import { registerRawBodyJsonParser } from '../../../api/src/lib/raw-body-json-parser.js'
import { registerTriggerIntakeRoutes } from '../../../api/src/routes/trigger-intake.js'
import type { RouteDeps } from '../../../api/src/routes/types.js'
import { receiveRepositoryDelivery } from '../../../api/src/services/repository-intake.js'
import { pauseAgentTrigger, resumeAgentTrigger } from '../../../api/src/services/trigger-crud.js'
import { dispatchAgentTrigger } from '../../../api/src/services/trigger-dispatch.js'
import { listTriggerDeliveryHistory } from '../../../api/src/services/trigger-history.js'
import { connectRepository } from '../../src/run/pa-tools/repository-setup.js'
import { captureChatTriggerOrigin } from '../../src/run/pa-tools/own-trigger-scope.js'
import { resolveActingMember } from '../../src/run/pa-tools/access.js'
import { runAgentTriggerCreateTool } from '../../src/run/pa-tools/provisioning.js'
import { runAgentTriggerListTool, runAgentTriggerUpdateTool } from '../../src/run/pa-tools/agent-lifecycle.js'
import { operatorContext, seedProjectOperatorWorld } from './project-operator-fixture.js'
import { inspect, install } from '../../src/repository-hooks/sender.js'
import type { HostRequest } from '../../src/repository-hooks/host.js'
import type { RepositoryComputer } from '../../src/run/repository-computer.js'
import { runDatabaseTest } from './support.js'

for (const provider of ['github', 'forgejo'] as const) {
  runDatabaseTest(provider + ' reconciles both ends, proves a project ticket and records pending live events without dispatch', async t => {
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
    let callback = ''
    let testRef = ''
    let hookId = 11
    let pingWhileInstalling: (() => Promise<void>) | undefined
    let refuseInstall = false
    let lostBeforeWrite = false
    let recordedBeforeWrite = false
    const request: HostRequest = async (path, method, body) => {
      if (path === '/user') return { login: 'owner' }
      if (path === '/repos/demo/team') return { id: 23, full_name: setup.repository }
      if (path.endsWith('/pulls/7')) return { number: 7, base: { ref: 'main', repo: { id: 23 } }, head: { sha: 'a'.repeat(40) } }
      if (path.includes('/hooks?')) return path.includes('page=2') ? [] : hooks
      if (path.endsWith('/pings')) { await pingWhileInstalling?.(); return null }
      if (path.includes('/tests')) { testRef = new URL(path, origin).searchParams.get('ref') ?? ''; return null }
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
        callback = input.config.url
        writes++
        if (method === 'PATCH') assert.ok(github && path.endsWith('/hooks/' + hookId))
        else assert.equal(hooks.length, 1)
        hooks[1] = github
          ? { id: hookId, name: 'web', active: true, events: input.events,
            config: { url: input.config.url, content_type: 'json' } }
          : { id: hookId, type: 'forgejo', active: true, branch_filter: '*',
            events: ['pull_request', 'pull_request_comment', 'pull_request_review_approved',
              'pull_request_review_rejected', 'pull_request_review_comment',
              'action_run_failure', 'action_run_success', 'action_run_recover'],
            config: { url: input.config.url, content_type: 'json', http_method: 'post' } }
      }
      return []
    }
    let loseReply = true
    const computer: RepositoryComputer = async ({ setup, sender, readback, attemptId }) => {
      if (readback) return install(request, setup, { ...readback, generation: attemptId },
        origin + '/api/triggers/' + readback.triggerId + '/webhook')
      if (!sender) return { kind: 'inspected', identity: await inspect(request, setup),
        publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString() }
      const reserved = await db.agentTrigger.findUniqueOrThrow({ where: { id: sender.triggerId } })
      recordedBeforeWrite = !!readRepositorySource(reserved.config)?.recoveryIds?.includes(sender.plan.target)
      if (lostBeforeWrite) throw new Error('timeout before host write')
      if (refuseInstall) return { kind: 'refused', reason: 'rights' }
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
    await t.test('the issued callback is durable before dispatch', () => assert.ok(recordedBeforeWrite))
    const afterLease = async (action: RepositorySetup['action'] = 'connect', delay = 31_000) => {
      const row = await db.agentTrigger.findFirstOrThrow({ where: { agentId } })
      const state = readRepositorySource(row.config)!
      const until = state.setupUntil ?? state.pendingInstall?.reconcileUntil ?? Date.now()
      const clock = t.mock.method(Date, 'now', () => until + delay)
      try { return await connect(action) } finally { clock.mock.restore() }
    }
    await t.test('an uncertain install holds the full lease against a second Computer', async () => {
      const row = await db.agentTrigger.findFirstOrThrow({ where: { agentId } })
      const live = readRepositorySource(row.config)!
      assert.ok(live.pendingInstall && live.setupUntil && live.setupUntil > Date.now())
      assert.ok(live.setupUntil - Date.now() < 60_000)
      assert.match(await connect(), /in progress/)
    })
    if (!github) await t.test('a retry during the commit grace cannot confirm or enable the sender', async () => {
      const pending = await afterLease('connect', 1)
      assert.match(pending, /pending reconciliation/i)
      const row = await db.agentTrigger.findFirstOrThrow({ where: { agentId } })
      const source = readRepositorySource(row.config)!
      assert.ok(source.pendingInstall && !repositoryVerified(source))
      assert.equal(row.enabled, false)
    })
    const second = await afterLease()
    assert.ok(!second.includes(secret))
    assert.equal(hooks.length, 2)
    assert.ok(writes > 0)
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
    const initial = (await read()).config
    await db.agentTrigger.update({ where: { id: triggerId }, data: { config: { repositorySource: {} } } })
    await assert.rejects(resumeAgentTrigger(db, access), /repair|verify/i)
    await db.agentTrigger.update({ where: { id: triggerId }, data: { config: initial! } })
    const probe = github ? 'ping' : 'push'
    const send = async (delivery: string, options: {
      key?: string; repo?: number; event?: string; extra?: string; number?: number; alias?: boolean;
      override?: string; body?: string; head?: string } = {}) => {
      const event = options.event ?? (github ? 'pull_request_review' : 'pull_request_approved')
      const head = options.head ?? 'a'.repeat(40)
      const number = options.number ?? 7
      const payload = event === 'ping' ? { hook_id: hookId, hook: { id: hookId, config: { url: callback } } }
        : event === 'push' ? { before: head, after: head, ref: testRef, commits: [{ id: head }] }
        : event === 'issue_comment' ? { issue: { number, pull_request: {} }, comment: { id: 8, body: 'do not store' } }
        : event === 'check_run' ? { check_run: { id: 9, head_sha: head } }
        : { review: github ? { id: 333, state: 'approved' } : { type: 'approved', content: 'do not store' },
          action: github ? 'submitted' : 'reviewed', pull_request: { number, head: { sha: head }, base: { ref: 'main' }, body: 'do not store' } }
      const repository = { id: options.repo ?? 23 }
      const raw = options.body ?? JSON.stringify(event.startsWith('action_run_')
        ? { action: event.slice(11), prior_status: 'running', run: {
          id: 11, repository, commit_sha: head, workflow_id: 'ci.yml', event_payload: 'do not store' } }
        : { repository, ...payload }, null, 2)
      const mac = createHmac('sha256', options.key ?? secret).update(raw).digest('hex')
      const family = options.alias ? 'gitea' : provider
      return app.inject({ method: 'POST', url: '/api/triggers/' + triggerId + '/webhook', payload: raw + (options.extra ?? ''),
        headers: { 'content-type': 'application/json', 'x-nessie-signature': mac,
          [github ? 'x-hub-signature-256' : 'x-' + family + '-signature']: github ? 'sha256=' + mac : mac,
          ['x-' + family + '-delivery']: delivery, ['x-' + family + '-event']: options.override ?? event } })
    }
    await t.test('a PR-open payload with an unsigned review header proves no coverage', async () => {
      const spoof = await send(randomUUID(), { body: JSON.stringify({ repository: { id: 23 }, action: 'opened',
        pull_request: { number: 7, head: { sha: 'a'.repeat(40) } } }) })
      assert.ok([202, 400].includes(spoof.statusCode))
      assert.deepEqual(readRepositorySource((await read()).config)?.observed, [])
    })
    const delivery = randomUUID()
    assert.equal((await send(delivery, { key: randomUUID() })).statusCode, 401)
    assert.equal((await send(delivery, { extra: ' ' })).statusCode, 401)
    assert.equal((await send(delivery, { repo: 42 })).statusCode, 403)
    const responses = await Promise.all([send(delivery), send(delivery)])
    assert.deepEqual(responses.map(r => r.statusCode), [202, 202])
    assert.deepEqual(responses.map(r => r.json().data.existing).sort(), [false, true])
    const replay = await send(randomUUID(), { override: probe })
    assert.equal(replay.json().data.existing, true)
    await t.test('fingerprint replay returns the original durable receipt key', () => {
      assert.equal(replay.json().data.dedupeKey, 'repository:' + delivery)
    })
    await assert.rejects(update(true))
    assert.equal((await send(randomUUID(), { event: probe })).statusCode, 202)
    const source = readRepositorySource((await read()).config)!
    assert.ok(repositoryVerified(source))
    assert.deepEqual(source.observed, ['reviews'])
    const list = await runAgentTriggerListTool(chat, { agentId })
    assert.ok(!list.outputPreview.includes(secret))
    assert.match(list.outputPreview, /Signed delivery verified/)
    assert.ok(list.outputPreview.includes('/admin/automations/triggers/' + triggerId))
    assert.ok(list.outputPreview.includes('/projects/' + projectId + '/board?task=' + ticketId))
    const history = await listTriggerDeliveryHistory(db, access, {})
    assert.equal(history?.data.length, 3)
    assert.equal(await listTriggerDeliveryHistory(db, { ...access, teamId: randomUUID() }, {}), null)
    assert.equal((await send(randomUUID(), { number: 8, event: 'pull_request_comment' })).statusCode, 202)
    assert.deepEqual(readRepositorySource((await read()).config)?.observed, ['reviews'])
    assert.equal((await send(randomUUID(), { alias: !github, event: 'issue_comment' })).statusCode, 202)
    if (!github) {
      assert.equal((await send(randomUUID(), { event: 'action_run_failure', repo: 99 })).statusCode, 403)
      assert.equal((await send(randomUUID(), { event: 'action_run_success', head: 'b'.repeat(40) })).statusCode, 202)
      assert.ok(!readRepositorySource((await read()).config)?.observed.includes('checks'))
    }
    assert.equal((await send(randomUUID(), { event: github ? 'check_run' : 'action_run_success' })).statusCode, 202)
    assert.deepEqual(readRepositorySource((await read()).config)?.observed, ['reviews', 'comments', 'checks'])
    assert.equal((await update(true))?.enabled, true)
    assert.equal((await dispatchAgentTrigger(db, { triggerId, source: 'manual' })).kind, 'rejected')
    assert.equal((await send(randomUUID(), { event: github ? 'ping' : 'push' })).statusCode, 202)
    // A request decoded while testing may have waited for the enable lock.
    const body = { repository: { id: 23 }, pull_request: { number: 7 }, review: { id: 341 } }
    const raw = Buffer.from(JSON.stringify(body))
    const mac = createHmac('sha256', secret).update(raw).digest('hex')
    await receiveRepositoryDelivery(db, triggerId, source, secret, {
      [github ? 'x-hub-signature-256' : 'x-forgejo-signature']: github ? 'sha256=' + mac : mac,
      ['x-' + provider + '-delivery']: randomUUID(), ['x-' + provider + '-event']: 'pull_request_review',
    }, raw, body)
    const rows = await db.agentTriggerDelivery.findMany({ where: { triggerId } })
    const proof = rows.find(row => row.dedupeKey === 'repository:' + delivery)
    assert.equal((proof?.payload as { proofTicketId: string }).proofTicketId, ticketId)
    assert.equal(rows.filter(row => row.status === 'pending').length, 1)
    assert.equal(rows.filter(row => row.status === 'delivered').length, github ? 6 : 7)
    assert.ok(!JSON.stringify(rows.find(row => row.status === 'pending')?.payload).includes('proofTicketId'))
    assert.ok(rows.every(row => row.historyAudience === 'team' && !JSON.stringify(row).includes('do not store')))
    assert.equal(await db.run.count({ where: { triggerId } }), 0)
    assert.equal(await db.queueJob.count({ where: { payload: { path: ['triggerId'], equals: triggerId } } }), 0)
    const oldProbe = JSON.stringify(github
      ? { repository: { id: 23 }, hook_id: hookId, hook: { id: hookId, config: { url: callback } }, zen: 'delayed' }
      : { repository: { id: 23 }, before: 'a'.repeat(40), after: 'a'.repeat(40), ref: testRef, delayed: true })
    const reconnect = await connect()
    assert.match(reconnect, /pending/i)
    assert.doesNotMatch(reconnect, /Signed delivery verified/)
    assert.equal((await read()).enabled, false)
    if (!github) await t.test('Forgejo v15 review comments without a comment ID count as reviews', async () => {
      await send(randomUUID(), { event: 'pull_request_review_comment', body: JSON.stringify({
        action: 'reviewed', number: 7, pull_request: { number: 7 }, repository: { id: 23 },
        review: { type: 'comment', content: 'do not store' },
      }) })
      assert.deepEqual(readRepositorySource((await read()).config)?.observed, ['reviews'])
    })
    await send(randomUUID(), { body: oldProbe, event: probe })
    await assert.rejects(update(true))
    assert.equal((await send(randomUUID(), { event: probe })).statusCode, 202)
    assert.equal((await update(true)).enabled, true)
    assert.equal((await pauseAgentTrigger(db, access))?.enabled, false)
    assert.equal((await resumeAgentTrigger(db, access))?.enabled, true)
    await update(false)
    assert.equal((await send(randomUUID(), { number: 53 })).statusCode, 409)
    const scope = { projectId, agentId, teamId, targetChannelId,
      launchOrigin: captureChatTriggerOrigin(chat, await resolveActingMember(chat)) }
    await t.test('denied setup cannot roll back an explicit pause by another admin', async () => {
      await update(true)
      let calls = 0
      await assert.rejects(connectRepository(db, scope, setup, computer, origin, async () => {
        if (++calls === 2) {
          const { updatedAt } = await read()
          await pauseAgentTrigger(db, access)
          // Model a pause in the same timestamp tick as setup. Neither
          // enabled nor launchRevision changes when pausing a paused row.
          await db.agentTrigger.update({ where: { id: triggerId }, data: { updatedAt } })
          throw new Error('Project access revoked')
        }
      }), /Project access revoked/)
      assert.equal((await read()).enabled, false)
    })
    let admissions = 0
    const beforeDenial = writes
    await assert.rejects(connectRepository(db, scope, setup, computer, origin, async () => {
      if (++admissions === 2) throw new Error('Project access revoked')
    }), /Project access revoked/)
    const denied = readRepositorySource((await read()).config)!
    assert.equal(denied.hookId, String(hookId))
    assert.equal(denied.setupUntil, undefined)
    await t.test('admission refusal leaves no pending write', () => assert.equal(denied.pendingInstall, undefined))
    assert.equal(writes, beforeDenial)
    await connect()
    assert.equal((await send(randomUUID(), { event: probe })).statusCode, 202)
    const old = secret
    for (const retry of ['connect', 'repair', 'rotate'] as const) {
      loseReply = true
      assert.match(await connect(retry === 'repair' ? 'repair' : 'rotate'), /Repeat connect/)
      const replacementId = hookId
      const afterWrite = secret
      if (retry === 'rotate') await t.test('reconcile before rotating again', async () => {
        assert.match(await connect(retry), /pending reconciliation/i)
        assert.ok(secret === afterWrite)
      })
      assert.match(await afterLease(retry), /pending/i)
      await t.test('requested ' + retry + ' after an interrupted install', () => {
        assert.equal(secret === afterWrite, retry !== 'rotate')
        assert.equal(hookId, replacementId + (!github && retry === 'rotate' ? 1 : 0))
      })
      assert.equal(hooks.length, 2)
      assert.equal(await db.agentTrigger.count({ where: { agentId } }), 1)
      await assert.rejects(update(true))
      assert.equal((await send(randomUUID(), { event: probe })).statusCode, 202)
      assert.equal((await update(true)).enabled, true)
    }
    // Simulate losing the worker itself after the host acknowledged the write.
    const interruption = new AbortController()
    await assert.rejects(connectRepository(db, scope, { ...setup, action: 'rotate' }, async input => {
      const result = await computer(input)
      if (input.sender) {
        interruption.abort(new Error('Interrupted after write'))
        throw new Error('No response')
      }
      return result
    }, origin, async () => {}, interruption.signal), /Interrupted after write/)
    const stranded = readRepositorySource((await read()).config)!
    assert.ok(stranded.pendingInstall && stranded.setupUntil)
    assert.equal(stranded.pendingInstall.action, 'rotate')
    const afterCrash = hookId
    const clock = t.mock.method(Date, 'now', () => stranded.setupUntil! + 31_000)
    try {
      assert.match(await connect(), /pending/i)
    } finally { clock.mock.restore() }
    assert.equal(hookId, afterCrash)
    assert.equal(hooks.length, 2)
    assert.ok(secret !== old)
    assert.equal((await send(randomUUID(), { key: old })).statusCode, 401)
    await assert.rejects(update(true))
    assert.equal((await send(randomUUID(), { event: github ? 'ping' : 'push' })).statusCode, 202)
    assert.equal((await update(true))?.enabled, true)
    await connect('repair')
    await assert.rejects(update(true))
    await db.task.update({ where: { id: ticketId }, data: { archivedAt: new Date() } })
    assert.equal((await send(randomUUID(), { number: 53 })).statusCode, 409)
    const replacement = await db.task.create({ data: { organizationId, projectId, title: 'Replacement' } })
    setup.ticketId = replacement.id
    await assert.rejects(connect())
    await connect('repair')
    assert.equal((await send(randomUUID(), { event: probe })).statusCode, 202)
    assert.equal(readRepositorySource((await read()).config)?.ticketId, replacement.id)
    if (github) {
      hooks.splice(1, 1)
      hookId++
      pingWhileInstalling = async () => {
        await send(randomUUID(), { event: 'ping', override: 'pull_request' })
        assert.equal((await send(randomUUID(), { event: 'ping' })).statusCode, 202)
      }
      const repaired = await connect('repair')
      pingWhileInstalling = undefined
      await t.test('a signed replacement ping racing the new pin proves this install', async () => {
        assert.match(repaired, /Signed delivery verified/)
        assert.equal((await update(true)).enabled, true)
      })
    }
    refuseInstall = true
    assert.match(await connect(), /webhook read and write/)
    refuseInstall = false
    await t.test('a refused connect cannot block repairing an inactive sender', async () => {
      assert.ok(readRepositorySource((await read()).config)?.pendingInstall)
      const hook = hooks[1] as { active: boolean }
      hook.active = false
      assert.match(await afterLease('repair'), /Signed test pending/i)
      assert.ok((hooks[1] as { active: boolean }).active)
    })
    refuseInstall = true
    await connect('repair')
    refuseInstall = false
    const beforeRotation = secret
    await t.test('rotation after a refused repair always changes the signing key', async () => {
      assert.match(await afterLease('rotate'), /Signed test pending/i)
      assert.ok(beforeRotation !== secret)
    })
    if (github) await t.test('a signed ping for a different callback origin cannot verify this attempt', async () => {
      const wrong = callback.replace(origin, 'https://wrong.example')
      await send(randomUUID(), { event: 'ping', body: JSON.stringify({ repository: { id: 23 },
        hook_id: hookId, hook: { id: hookId, config: { url: wrong } } }) })
      await assert.rejects(update(true))
    })
    if (!github) for (const action of ['repair', 'rotate'] as const) {
      for (const timeout of [false, true]) {
        await t.test((timeout ? 'timed out ' : 'refused ') + action + ' before write keeps the confirmed sender', async () => {
          const originalId = hookId
          const originalKey = secret
          const originalUrl = callback
          refuseInstall = !timeout
          lostBeforeWrite = timeout
          const refused = await connect(action)
          refuseInstall = lostBeforeWrite = false
          assert.match(refused, timeout ? /Repeat connect/ : /webhook read and write/)
          const result = await afterLease()
          assert.match(result, /pending/i)
          assert.equal(hookId, originalId)
          assert.equal(callback, originalUrl)
          assert.ok(originalKey === secret && (await read()).signingSecret === originalKey)
          assert.equal((await send(randomUUID(), { event: probe })).statusCode, 202)
          assert.equal((await update(true)).enabled, true)
        })
      }
    }
    if (!github) {
      const retiring = secret
      loseReply = true
      await connect('rotate')
      const installed = secret
      assert.ok(retiring !== installed)
      lostBeforeWrite = true
      await afterLease()
      lostBeforeWrite = false
      const current = readRepositorySource((await read()).config)!
      await t.test('retiring keys cannot supply ordinary coverage while reconciling', async () => {
        const response = await send(randomUUID(), { key: retiring, event: 'issue_comment',
          body: JSON.stringify({ repository: { id: 23 }, issue: { number: 7, pull_request: {} }, comment: { id: 52 } }),
        })
        assert.equal(response.statusCode, 401)
        assert.deepEqual(readRepositorySource((await read()).config)?.observed, [])
      })
      await t.test('retiring keys cannot prove the attempt after its lease expires', async () => {
        const clock = t.mock.method(Date, 'now', () => current.setupUntil! + 1)
        try {
          const head = 'a'.repeat(40)
          assert.equal((await send(randomUUID(), { key: retiring, event: 'push', body: JSON.stringify({
            repository: { id: 23 }, before: head, after: head, ref: forgejoTestRef(current.generation),
          }) })).statusCode, 401)
        } finally { clock.mock.restore() }
      })
      for (const action of ['rotate', 'repair'] as const) {
        await t.test('unresolved rotation blocks a second ' + action + ' before dispatch', async () => {
          refuseInstall = true
          try { assert.match(await connect(action), /pending reconciliation/i) } finally { refuseInstall = false }
        })
      }
      await t.test('connect recovers the live key after a lost rotation and another refusal', async () => {
        assert.match(await afterLease(), /pending/i)
        assert.ok((await read()).signingSecret === installed)
        assert.equal((await send(randomUUID(), { event: probe })).statusCode, 202)
        assert.equal((await update(true)).enabled, true)
      })
    }
    assert.deepEqual(await db.board.findUnique({ where: { id: world.boardId } }), board)
    assert.deepEqual(hooks[0], other)
    assert.equal(hooks.length, 2)
  })
}
