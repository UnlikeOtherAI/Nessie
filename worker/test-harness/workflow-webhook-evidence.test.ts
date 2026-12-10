import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, createHmac, randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'

test('bearer and signed workflow webhook admission evidence', async t => {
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
    const receipt = { file, sha256: createHash('sha256').update(bytes).digest('hex') }
    files.push(receipt)
    return receipt
  }
  t.after(() => t.diagnostic(JSON.stringify(save('index.json', { sourceRevision, files }))))
  const { PrismaClient } = await import('@prisma/client')
  const { AuthorizedActionContextSchema, TriggerWebhookDispatchJobPayloadSchema } = await import('@nessie/schemas')
  const { createWorkflowTrigger, issueWebhookSecret } = await import('@nessie/team-admin')
  const { triggerWebhookEvidenceApi } = await import('../../api/test/fixtures/trigger-webhook-evidence.js')
  const { dispatchWebhookTrigger } = await import('../src/control/trigger-webhook.js')
  const { seedScope } = await import('./seed-scope.js')
  const prisma = new PrismaClient()
  assert.equal(await prisma.organization.count(), 0)
  const s = await seedScope(prisma, 'workflow-webhook')
  const app = triggerWebhookEvidenceApi(t)
  const triggerIds: string[] = []
  t.after(async () => {
    try {
      await prisma.queueJob.deleteMany({ where: { OR: [
        { payload: { path: ['actorContext', 'tenant', 'organizationId'], equals: s.organizationId } },
        ...triggerIds.map(id => ({ payload: { path: ['triggerId'], equals: id } })),
      ] } })
      await prisma.organization.delete({ where: { id: s.organizationId } })
      await prisma.user.delete({ where: { id: s.userId } })
    } finally {
      await prisma.$disconnect()
    }
  })
  const actorContext = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: s.userId, roles: ['owner'] },
    tenant: { organizationId: s.organizationId, projectId: s.projectId, teamId: s.teamId },
    actionContext: { requestId: randomUUID() },
  })
  const template = await prisma.workflowTemplate.create({ data: {
    organizationId: s.organizationId, name: 'Synthetic webhook workflow', graphJson: { steps: [] },
    createdByActorType: 'user', createdByActorId: s.userId,
  } })
  const rows = []
  const secrets = new Map<string, string>()
  for (const transport of ['http-webhook-bearer', 'http-webhook-signed'] as const) {
    const installation = await prisma.workflowInstallation.create({ data: {
      organizationId: s.organizationId, projectId: s.projectId, teamId: s.teamId, channelId: s.channelId,
      workflowTemplateId: template.id, workflowTemplateVersion: 1,
      createdByActorType: 'user', createdByActorId: s.userId, status: 'active', active: true,
    } })
    const trigger = await createWorkflowTrigger(prisma, installation.id, { type: 'webhook' }, { actorContext })
    assert.ok(trigger)
    triggerIds.push(trigger.id)
    if (transport === 'http-webhook-bearer') {
      const issued = await issueWebhookSecret(prisma, { organizationId: s.organizationId, triggerId: trigger.id })
      assert.equal(issued.kind, 'issued')
      secrets.set(trigger.id, issued.secret)
    } else {
      const secret = randomUUID()
      await prisma.agentTrigger.update({ where: { id: trigger.id }, data: { signingSecret: secret } })
      secrets.set(trigger.id, secret)
    }
    rows.push({
      key: { entry: '06.03', transport, principalMode: 'workflow-controller', operation: 'invoke-entry',
        stage: 'admission', audience: 'installation' },
      status: 'partial', fixtureRevision: installation.workflowTemplateVersion, actor: installation.id,
      target: installation.id, triggerId: trigger.id,
      arms: (['allow', 'deny'] as const).map(state => ({
        state, occurrence: randomUUID(), attempts: { api: randomUUID(), worker: randomUUID() },
        stageAtDenial: state === 'deny' ? 'pause after intake, before worker dispatch' : null,
        expectedAdmittedRuns: state === 'allow' ? 1 : 0,
      })),
    })
  }
  const plan = save('plan.json', { sourceRevision, teamId: s.teamId, rows })
  for (const row of rows) {
    const secret = secrets.get(row.triggerId)
    assert.ok(secret)
    const signed = row.key.transport === 'http-webhook-signed'
    for (const arm of row.arms) {
      const raw = JSON.stringify({ occurrence: arm.occurrence })
      const credentials = signed
        ? { 'x-nessie-signature': 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex') }
        : { authorization: 'Bearer ' + secret }
      const send = (authenticate = true) => app.inject({ method: 'POST',
        url: signed ? '/api/triggers/' + row.triggerId + '/webhook' : '/api/triggers/webhook',
        payload: raw, headers: { 'content-type': 'application/json',
          'x-nessie-delivery-id': arm.occurrence, ...(authenticate ? credentials : {}) } })
      const rejected = await send(false)
      const accepted = await send()
      const replay = await send()
      const id = row.key.transport + '-' + arm.state
      save(id + '-api.json', { plan, attempt: arm.attempts.api, status: accepted.statusCode,
        body: accepted.body, replay: replay.body, unauthenticated: { status: rejected.statusCode, body: rejected.body } })
      assert.equal(rejected.statusCode, 401)
      assert.equal(accepted.statusCode, 202)
      assert.equal(accepted.json().data.existing, false)
      assert.equal(replay.json().data.existing, true)
      const idempotencyKey = 'trigger-webhook:' + row.triggerId + ':' + arm.occurrence
      const job = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey } })
      const payload = TriggerWebhookDispatchJobPayloadSchema.parse(job.payload)
      if (arm.state === 'deny') {
        await prisma.workflowInstallation.update({ where: { id: row.target }, data: { status: 'paused' } })
      }
      await dispatchWebhookTrigger(prisma, payload)
      await dispatchWebhookTrigger(prisma, payload)
      const deliveries = await prisma.agentTriggerDelivery.findMany({ where: {
        triggerId: row.triggerId, dedupeKey: 'webhook:' + arm.occurrence,
      }, include: { workflowRuns: true } })
      const runs = deliveries.flatMap(delivery => delivery.workflowRuns)
      const queued = await prisma.queueJob.findMany({ where: {
        idempotencyKey: { in: runs.map(run => 'workflow-run:start:' + run.id) },
      } })
      save(id + '-worker.json', { plan, attempt: arm.attempts.worker, ingressJobId: job.id, deliveries, queued })
      assert.equal(deliveries.length, 1)
      assert.equal(runs.length, arm.expectedAdmittedRuns)
      assert.equal(queued.length, arm.expectedAdmittedRuns)
      if (arm.state === 'allow') {
        assert.equal(runs[0]!.startedByActorType, 'service')
        assert.equal(runs[0]!.startedByActorId, row.actor)
      } else {
        assert.equal(deliveries[0]!.status, 'skipped')
      }
    }
  }
})
