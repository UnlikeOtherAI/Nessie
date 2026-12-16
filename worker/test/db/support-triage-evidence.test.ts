import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { requireSupportEvidence } from '../../../packages/team-admin/src/support-triage-evidence.js'
import { dispatchWebhookTrigger } from '../../src/control/trigger-webhook.js'
import { runDatabaseTest } from './support.js'
import { seedSentry } from './sentry-webhook-fixture.js'

runDatabaseTest('only an active same-team Sentry integration can substantiate a project issue', async t => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const s = await seedSentry(prisma)
  t.after(s.cleanup)
  const scope = { organizationId: s.organization.id, teamId: s.team.id, projectId: s.project.id, boardId: s.board.id }
  const check = (target = scope) => requireSupportEvidence(prisma, target, [{ provider: 'sentry', reference: '123' }])
  await assert.rejects(check())
  await dispatchWebhookTrigger(prisma, { triggerId: s.trigger.id, dedupeKey: randomUUID(), payload: {
    issueId: '123', projectSlug: 'nessie-server', kind: 'issue', title: 'Synthetic failure',
    level: 'error', seenAt: '2026-11-10T09:00:00.000Z',
  } }, s.admission)
  await check()
  await assert.rejects(check({ ...scope, teamId: randomUUID() }))
  await assert.rejects(check({ ...scope, boardId: randomUUID() }))
  await prisma.agentTrigger.update({ where: { id: s.trigger.id }, data: { enabled: false } })
  await assert.rejects(check())
})
