import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'
import { createMockLlmServer, parseScenario } from '@nessie/mock-llm'

const sha = value => createHash('sha256').update(value).digest('hex')
const event = (type, data) => appendFileSync('/out/events.jsonl', JSON.stringify({ type, at: performance.now(), ...data }) + '\n')
const ids = { thread: 'thread-arrival', message: 'arrival', attachment: 'fixture-text' }
const call = (id, toolName, args) => ({ toolCalls: [{ toolCallId: id, toolName, arguments: args }] })
const scope = 'https://www.googleapis.com/auth/gmail.readonly'

test('ordinary connected mailbox lifecycle', { timeout: 900_000 }, async t => {
  assert.ok(globalThis[Symbol.for('nessie.test.loopbackOnly')])
  const db = new URL(process.env.DATABASE_URL)
  assert.equal(db.hostname, '127.0.0.1')
  assert.equal(db.pathname, '/mailbox_qualification_test')
  const census = readFileSync('/out/inventory.json')
  assert.equal(sha(census), 'b0519016e697bd0a6e4458a45522f0165bee213360137296f5dca8b6c52dd3b1')
  const keys = JSON.parse(census).cases.filter(row => row.entry === '11.03' && ['read-mail-thread','read-mail-attachment'].includes(row.operation))
  assert.equal(keys.length, 2)
  const scenario = parseScenario({ name: 'ordinary-mail', turns: [
    call('load', 'tool_catalog', { action: 'load', operationIds: ['gmail_thread_read', 'gmail_attachment_read'] }),
    call('thread', 'gmail_thread_read', { threadId: ids.thread }),
    call('file', 'gmail_attachment_read', { messageId: ids.message, attachmentId: ids.attachment }),
    { text: 'Completed the fixture read.' },
  ] })
  const mock = await createMockLlmServer({ scenario })
  t.after(() => mock.close())
  Object.assign(process.env, { NESSIE_COMMS_GOOGLE_CLIENT_ID: 'fixture', NESSIE_GOOGLE_APPROVED_CAPABILITIES: 'gmail.read',
    NESSIE_MODEL_PROVIDER: 'openai', NESSIE_MODEL_NAME: 'mock-model', NESSIE_MODEL_BASE_URL: mock.url + '/v1',
    NESSIE_MODEL_API_KEY: 'fixture', OPENAI_API_KEY: 'fixture' })
  const { startMockPipeline } = await import('./pipeline.ts')
  const { executeRunJob } = await import('../src/run/execute.ts')
  const { registerCommsConnectionRoutes } = await import('../../api/src/routes/comms-connections.ts')
  const { triggerResourceApi } = await import('../../api/test/fixtures/trigger-resource-api.ts')
  const { createServerContext } = await import('../../api/src/lib/server-context.ts')
  const { executeCommsIncrementalSyncJob } = await import('../src/control/comms-sync.ts')
  const { dispatchEventTriggers } = await import('../src/control/trigger-events.ts')
  const { registerConnector } = await import('@nessie/comms-connect')
  const { normalizeGmailMessage } = await import('@nessie/comms-google')
  const pipeline = await startMockPipeline({ workers: 0 })
  t.after(() => pipeline.stop())
  const server = createServerContext()
  t.after(() => server.disconnectPrismaClient())
  const prisma = server.prisma
  const cases = []
  const byToken = new Map()
  const byOwner = new Map()
  const providerMessage = c => ({ id: ids.message, threadId: ids.thread, internalDate: '1780000000000',
    labelIds: ['INBOX'], snippet: c.threadMarker, payload: { mimeType: 'multipart/mixed',
      headers: [{ name: 'From', value: 'sender@example.test' }, { name: 'Subject', value: 'Synthetic mail' }],
      parts: [{ mimeType: 'text/plain', body: { data: Buffer.from(c.threadMarker).toString('base64url') } },
        { filename: c.filename, mimeType: 'text/plain', body: { attachmentId: ids.attachment, size: c.fileMarker.length } }] } })
  function mailFetch(side, url, init) {
    const address = new URL(url)
    assert.equal(address.origin, 'https://gmail.googleapis.com')
    assert.equal(init.method ?? 'GET', 'GET')
    const c = byToken.get(new Headers(init.headers).get('authorization'))
    assert.ok(c, 'unknown fixture mailbox credential')
    const path = address.pathname
    event('provider-read', { owner: c.owner, account: c.account, side, path, arm: c.arm })
    if (path.endsWith('/threads/' + ids.thread)) return Response.json({ id: ids.thread, messages: [providerMessage(c)] })
    if (path.endsWith('/messages/' + ids.message)) return Response.json(providerMessage(c))
    assert.ok(path.endsWith('/messages/' + ids.message + '/attachments/' + ids.attachment), path)
    return Response.json({ size: c.fileMarker.length, data: Buffer.from(c.fileMarker).toString('base64url') })
  }
  globalThis[Symbol.for('nessie.fixture.mailFetch')] = mailFetch
  registerConnector('google', () => ({
    provider: 'google',
    connect: async ({ userId, code }) => {
      const c = byOwner.get(userId)
      assert.ok(c && code === c.code)
      return { externalUserId: c.email, externalTenantId: c.email, providerAccountId: c.owner,
        grantedScopes: [scope], credential: { accessToken: c.token, scopes: [scope] } }
    },
    discoverResources: async () => [], renewSubscriptions: async () => [],
    runIncrementalSync: async ctx => {
      const c = byOwner.get(ctx.ownerUserId)
      assert.equal(ctx.id, c.account)
      assert.equal(ctx.credential.accessToken, c.token)
      event('provider-poll', { owner: c.owner, account: ctx.id, arm: c.arm })
      return { events: [normalizeGmailMessage(c.email, providerMessage(c))], hasMore: false, checkpoint: { cursor: 'fixture' } }
    },
    readMailAutomationPlacement: async () => ({ folderIds: ['INBOX'], automationExcluded: false }),
    disconnect: async () => undefined,
  }))
  for (let i = 0; i < 52; i++) {
    const org = await prisma.organization.create({ data: { name: 'Mailbox fixture ' + i } })
    const email = randomUUID() + '@example.test'
    const person = await prisma.user.create({ data: { displayName: 'Synthetic owner', email } })
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Mail fixture' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Mail team' } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: person.id, role: 'member' } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: person.id, role: 'member' } })
    const agent = await prisma.agent.create({ data: { name: 'Mail assistant', organizationId: org.id,
      agentKind: 'personal_assistant', systemManaged: true, delegationMode: 'act_as_requesting_user', surfacePolicy: 'dm_only' } })
    const c = { owner: person.id, team: team.id, org: org.id, project: project.id, agent: agent.id, email,
      filename: 'fixture-' + i + '.txt', arm: 'allow', threadMarker: randomUUID(), fileMarker: randomUUID(), token: randomUUID(), code: randomUUID() }
    cases.push(c)
    byOwner.set(c.owner, c)
    byToken.set('Bearer ' + c.token, c)
    c.api = await triggerResourceApi(t, { organizationId: c.org, projectId: c.project, teamId: c.team, userId: c.owner },
      c.owner, { server, mailFetch: (url, init) => mailFetch('api', url, init), register(app, deps) {
        app.addHook('onRequest', async req => event('ingress', { owner: c.owner, id: req.id, method: req.method, route: req.routeOptions.url }))
        app.addHook('onSend', async (req, reply, payload) => {
          if (req.routeOptions.url.endsWith('/attachments/:attachmentIndex') && reply.statusCode === 200) {
            assert.ok(Buffer.isBuffer(payload))
            event('attachment-response', { owner: c.owner, requestId: req.actorContext.actionContext.requestId,
              digest: sha(payload), mime: reply.getHeader('content-type'), disposition: reply.getHeader('content-disposition') })
          }
          return payload
        })
        app.addHook('onResponse', async (req, reply) => event('http', { owner: c.owner, id: req.id,
          route: req.routeOptions.url, method: req.method, status: reply.statusCode, principal: req.actorContext?.actor.actorId,
          roles: req.actorContext?.actor.roles, team: req.actorContext?.tenant.teamId, auth: req.authenticatedWith,
          requestId: req.actorContext?.actionContext.requestId }))
        registerCommsConnectionRoutes(app, deps)
      } })
  }
  writeFileSync('/out/plan.json', JSON.stringify({ version: 2, keys, cases: cases.map(c => ({
    owner: c.owner, team: c.team, project: c.project, agent: c.agent, org: c.org,
    filename: c.filename, mime: 'text/plain', threadDigest: sha(c.threadMarker), attachmentDigest: sha(c.fileMarker),
  })), arms: ['connected', 'owner-disconnected'], ids }))
  async function phase(name, selected, operation) {
    const results = await Promise.allSettled(selected.map(async c => {
      try { await operation(c) } catch (error) {
        event('fixture-error', { phase: name, owner: c.owner, message: String(error.message).slice(0, 300) })
        throw error
      }
    }))
    event('phase', { name, total: selected.length, rejected: results.filter(r => r.status === 'rejected').length })
  }
  await phase('connect', cases, async c => {
    const start = await c.api.request('POST', '/api/v1/comms/connections/google/start', { capabilities: ['gmail.read'] })
    assert.equal(start.status, 200, start.body)
    const state = new URL(JSON.parse(start.body).data.authorizeUrl).searchParams.get('state')
    assert.ok(state)
    const callback = await c.api.request('GET', '/api/comms/connections/google/callback?' + new URLSearchParams({ state, code: c.code }))
    assert.equal(callback.status, 302)
    const connection = await prisma.commsConnection.findFirstOrThrow({ where: { ownerUserId: c.owner, teamId: c.team, status: 'active' } })
    c.account = connection.id
    const channel = await prisma.channel.create({ data: { label: 'Assistant', organizationId: c.org, projectId: c.project,
      teamId: c.team, type: 'dm', visibility: 'private', systemChannelType: 'personal_assistant',
      dmKey: 'pa:' + [c.org, c.owner, c.team].join(':'), members: { create: { userId: c.owner } } } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id } })
    await prisma.agentBinding.create({ data: { agentId: c.agent, channelId: channel.id } })
    const trigger = await prisma.agentTrigger.create({ data: { agentId: c.agent, targetChannelId: channel.id,
      targetThreadId: thread.id, type: 'event', config: { createdByUserId: c.owner,
        launchOrigin: { organizationId: c.org, projectId: c.project, teamId: c.team, userId: c.owner },
        events: ['comms.email.received'], filter: { connectionId: c.account } } } })
    c.trigger = trigger.id
    event('connected', { owner: c.owner, account: c.account, trigger: c.trigger, thread: thread.id })
  })
  const connected = cases.filter(c => c.account)
  const poll = async c => executeCommsIncrementalSyncJob({ prisma, encryptionSecret: server.encryptionKeyRing,
    humanAuthorityAdmission: server.humanAuthority }, { connectionId: c.account })
  async function reads(phaseName, selected) {
    for (const resource of ['thread', 'attachment']) await phase(phaseName + '-' + resource, selected, async c => {
      const suffix = resource === 'thread' ? '' : '/messages/arrival/attachments/0'
      const marker = resource === 'thread' ? c.threadMarker : c.fileMarker
      const path = '/api/v1/comms/mail/accounts/gmail/' + c.account + '/threads/' + ids.thread + suffix
      const result = await c.api.request('GET', path)
      const markers = cases.flatMap(other => [other.threadMarker, other.fileMarker]).filter(m => result.body.includes(m))
      event('resource', { owner: c.owner, account: c.account, arm: c.arm, resource, requestId: result.requestId,
        status: result.status, bodyHash: sha(result.body), observed: markers.map(sha), expected: sha(marker) })
    })
  }
  await reads('allow-read', connected)
  await phase('allow-poll', connected, async c => {
    await poll(c)
    const jobs = await prisma.queueJob.findMany({ where: { topic: 'trigger.event.dispatch',
      payload: { path: ['payload','connectionId'], equals: c.account } } })
    for (const job of jobs) await dispatchEventTriggers(prisma, job.payload, {}, server.humanAuthority, job.id)
    event('poll', { owner: c.owner, account: c.account, arm: c.arm, jobs: jobs.map(j => j.id) })
  })
  // Claim genuine queued work, with a bounded worker pool independent of API width.
  const runs = await prisma.run.findMany({ where: { triggerId: { in: connected.map(c => c.trigger).filter(Boolean) } } })
  if (runs.length) {
    const ac = new AbortController()
    let settled = 0
    const consume = async (job, { signal }) => {
      event('claim', { job: job.id, run: job.payload.runId })
      try { await executeRunJob(pipeline.deps, job.payload, { attempt: job.attempt, maxAttempts: job.maxAttempts }, { signal }) }
      finally { settled++ }
    }
    const subs = Array.from({ length: 2 }, () => pipeline.queueProvider.subscribe('run.execute', consume, { signal: ac.signal }))
    try { await pipeline.waitForTerminalRuns(runs.map(r => r.id), 360_000) }
    finally { ac.abort(); await Promise.allSettled(subs.map(sub => sub.done)) }
    event('drain', { planned: runs.length, settled })
  }
  // Hold all owners connected while the runner's read-only observer takes its snapshot.
  writeFileSync('/out/connected.ready', '')
  const deadline = Date.now() + 60_000
  while (!existsSync('/out/connected.observed')) {
    assert.ok(Date.now() < deadline, 'missing read-only connected checkpoint')
    await new Promise(resolve => setTimeout(resolve, 200))
  }
  await phase('disconnect', connected, async c => {
    const result = await c.api.request('DELETE', '/api/v1/comms/connections/' + c.account)
    event('disconnect', { owner: c.owner, account: c.account, status: result.status, requestId: result.requestId })
    if (result.status === 204) c.arm = 'deny'
  })
  const disconnected = connected.filter(c => c.arm === 'deny')
  await reads('deny-read', disconnected)
  await phase('deny-poll', disconnected, async c => {
    await poll(c)
    const jobs = await prisma.queueJob.findMany({ where: { topic: 'trigger.event.dispatch',
      payload: { path: ['payload','connectionId'], equals: c.account } } })
    event('poll', { owner: c.owner, account: c.account, arm: c.arm, jobs: jobs.map(j => j.id) })
  })
  assert.equal(connected.length, cases.length, 'ordinary member connection admission')
  assert.equal(disconnected.length, connected.length)
})