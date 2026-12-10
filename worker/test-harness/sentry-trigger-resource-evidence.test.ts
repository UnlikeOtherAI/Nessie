import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, createHmac, randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'
import type { RouteDeps } from '../../api/src/routes/types.js'

const hash = (data: string) => createHash('sha256').update(data).digest('hex')

test('signed Sentry ingress and current ticket-write authority', async t => {
  const address = new URL(process.env.DATABASE_URL ?? '')
  assert.ok(['postgres:', 'postgresql:'].includes(address.protocol)
    && ['localhost', '127.0.0.1', '[::1]'].includes(address.hostname)
    && !address.searchParams.has('host') && address.pathname === '/private_trigger_evidence_test')
  const output = process.env.NESSIE_TRIGGER_RESOURCE_EVIDENCE
  assert.ok(output, 'Set NESSIE_TRIGGER_RESOURCE_EVIDENCE to a fresh evidence directory')
  process.env.NESSIE_DB_URL = process.env.DATABASE_URL
  const git = (args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim()
  assert.equal(git(['status', '--porcelain', '--untracked-files=no']), '')
  const sourceRevision = git(['rev-parse', 'HEAD'])
  const dir = resolve(output)
  mkdirSync(dir)
  const files: { file: string; sha256: string }[] = []
  const save = (file: string, data: unknown) => {
    const bytes = JSON.stringify(data, null, 2) + '\n'
    writeFileSync(join(dir, file), bytes, { flag: 'wx', mode: 0o600 })
    const receipt = { file, sha256: hash(bytes) }
    files.push(receipt)
    return receipt
  }
  t.after(() => t.diagnostic(JSON.stringify(save('index.json', { sourceRevision, files }))))

  const { PrismaClient } = await import('@prisma/client')
  const { TriggerWebhookDispatchJobPayloadSchema } = await import('@nessie/schemas')
  const { sentryTaskId } = await import('@nessie/team-admin')
  const { default: Fastify } = await import('fastify')
  const { registerTriggerIntakeRoutes } = await import('../../api/src/routes/trigger-intake.js')
  const { createServerContext } = await import('../../api/src/lib/server-context.js')
  const { dispatchWebhookTrigger } = await import('../src/control/trigger-webhook.js')
  const { TriggerLaunchOriginError } = await import('../src/control/trigger-origin.js')
  const { seedSentry } = await import('../test/db/sentry-webhook-fixture.js')
  const prisma = new PrismaClient()
  assert.equal(await prisma.organization.count(), 0)
  const s = await seedSentry(prisma)
  const legacySecret = randomUUID()
  const legacy = await prisma.agentTrigger.create({ data: {
    agentId: s.agent.id, targetChannelId: s.channel.id, targetThreadId: s.thread.id,
    type: 'webhook', signingSecret: legacySecret, config: { sentry: s.settings },
  } })
  const server = createServerContext()
  const app = Fastify()
  t.after(async () => {
    await app.close()
    await server.disconnectPrismaClient()
    try {
      await prisma.queueJob.deleteMany({ where: { payload: { path: ['triggerId'], equals: legacy.id } } })
      await s.cleanup()
    } finally {
      await prisma.$disconnect()
    }
  })
  app.removeContentTypeParser('application/json')
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (request, raw, done) => {
    Object.assign(request, { rawBody: raw })
    try { done(null, JSON.parse(String(raw))) } catch (error) { done(error as Error) }
  })
  registerTriggerIntakeRoutes(app, server as RouteDeps)

  const rows = (['allow', 'deny', 'missing-origin'] as const).map((state, index) => {
    const issueId = String(100 + index)
    const title = 'Synthetic Sentry ticket ' + issueId
    const args = { organizationId: s.organization.id, boardId: s.board.id,
      sentryOrganization: s.settings.organizationSlug, projectSlug: 'nessie-server', issueId }
    return { state, issueId, title, taskId: sentryTaskId(args),
      actor: state === 'missing-origin' ? legacy.id : s.trigger.id,
      responsibleHuman: state === 'missing-origin' ? null : s.user.id,
      boardId: s.board.id, attempts: { api: randomUUID(), worker: randomUUID() },
      expectedTitleSha256: state === 'allow' ? hash('SERVER-' + issueId + ': ' + title) : null }
  })
  const plan = save('plan.json', {
    sourceRevision,
    fixture: { triggerId: s.trigger.id, teamId: s.team.id, boardId: s.board.id },
    rows: [
      { key: { entry: '06.04', transport: 'http-webhook', principalMode: 'configured-service',
        operation: 'create-ticket', stage: 'write', audience: 'configured-board' },
      status: 'partial', apiBoundary: 'signed event intake only', workerBoundary: 'ticket mutation',
      arms: rows.filter(row => row.state !== 'missing-origin') },
      { key: { entry: '06.06', transport: 'worker', principalMode: 'configured-service',
        operation: 'apply-control-admission', stage: 'admission', audience: 'configured-destination' },
      status: 'worker-only', arms: rows.filter(row => row.state === 'missing-origin') },
    ],
  })
  for (const row of rows) {
    const raw = JSON.stringify({ action: 'created', data: { issue: {
      id: row.issueId, shortId: 'SERVER-' + row.issueId, title: row.title, level: 'error',
      web_url: 'https://unlikeotherai.sentry.io/issues/' + row.issueId + '/',
      firstSeen: '2026-11-10T09:00:00Z', lastSeen: '2026-11-10T10:00:00Z', count: '1',
      project: { slug: 'nessie-server' },
    } } })
    const secret = row.state === 'missing-origin' ? legacySecret : s.secret
    const signature = createHmac('sha256', secret).update(raw).digest('hex')
    const send = (body: string) => app.inject({ method: 'POST', url: '/api/triggers/' + row.actor + '/webhook',
      payload: body, headers: { 'content-type': 'application/json', 'sentry-hook-resource': 'issue',
        'sentry-hook-signature': signature } })
    const refused = await send(raw + ' ')
    const accepted = await send(raw)
    const replay = await send(raw)
    save(row.state + '-api.json', { plan, attempt: row.attempts.api, requestDigest: hash(raw),
      refused: { status: refused.statusCode, body: refused.body },
      accepted: { status: accepted.statusCode, body: accepted.body },
      replay: { status: replay.statusCode, body: replay.body } })
    assert.equal(refused.statusCode, 401)
    assert.equal(accepted.statusCode, 202)
    assert.equal(accepted.json().data.existing, false)
    assert.equal(replay.json().data.existing, true)
    const jobs = await prisma.queueJob.findMany({ where: { topic: 'trigger.webhook.dispatch',
      AND: [{ payload: { path: ['triggerId'], equals: row.actor } },
        { payload: { path: ['payload', 'issueId'], equals: row.issueId } }] } })
    assert.equal(jobs.length, 1)
    const payload = TriggerWebhookDispatchJobPayloadSchema.parse(jobs[0]!.payload)
    if (row.state === 'deny') {
      await prisma.teamMember.deleteMany({ where: { teamId: s.team.id, userId: s.user.id } })
    }
    let refusal: string | undefined
    try {
      await dispatchWebhookTrigger(prisma, payload, s.admission)
    } catch (error) {
      if (!(error instanceof TriggerLaunchOriginError)) throw error
      refusal = error.message
    }
    const deliveries = await prisma.agentTriggerDelivery.findMany({ where: { triggerId: row.actor,
      dedupeKey: 'webhook:' + payload.dedupeKey }, select: { id: true, status: true, errorMessage: true } })
    const task = await prisma.task.findUnique({ where: { id: row.taskId },
      select: { id: true, title: true, boardId: true } })
    save(row.state + '-worker-decision.json', {
      plan, attempt: row.attempts.worker, jobId: jobs[0]!.id, deliveries, refusal,
    })
    save(row.state + '-worker-effect.json', { plan, attempt: row.attempts.worker, jobId: jobs[0]!.id, task })
    assert.equal(deliveries.length, 1)
    if (row.state === 'allow') {
      assert.equal(refusal, undefined)
      assert.equal(deliveries[0]!.status, 'delivered')
      assert.ok(task?.title)
      assert.equal(task.boardId, s.board.id)
      assert.equal(hash(task.title), row.expectedTitleSha256)
    } else {
      assert.notEqual(deliveries[0]!.status, 'delivered')
      assert.equal(task, null)
      if (row.state === 'missing-origin') {
        assert.match(refusal ?? '', /original launch identity is missing/)
        const runs = await prisma.run.count({ where: { triggerId: legacy.id } })
        assert.equal(runs, 0)
        save(row.state + '-run-rows.json', { plan, attempt: row.attempts.worker, runs })
      }
    }
  }
})
