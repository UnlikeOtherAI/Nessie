import assert from 'node:assert/strict'
import test from 'node:test'

import { CLIENTS_CARRIED_PERSON_REFUSED, type CommsContactAgentRequest } from '@nessie/schemas'

import { runClientsTasksReadTool } from '../../src/run/pa-tools/clients-identity-tool.js'
import { CLIENTS_CARRIED_PERSON_REFUSAL } from '../../src/run/pa-tools/clients-carried-person.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { enableClientsWriters } from '../clients-writers.js'
import { withClients } from './clients-fixture.js'

/*
 * A scheduled run reads next steps and records as the person it carries
 * (docs/standards/clients-crm-records.md → "Reads"). The API verifies that
 * person again on every call; when it refuses them, the run fails once and
 * its schedule moves to `needs_reauthorization`, with one health alert, so
 * the person who set it is told to sign in again.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('a refused carried person pauses the schedule for reauthorization; a verified one reads', async (t) => {
  // The Reads only role is a writer the readers release holds back.
  enableClientsWriters(t)
  await withClients(async (fixture) => {
    await fixture.grant('read')
    const trigger = await fixture.prisma.agentTrigger.create({ data: { type: 'scheduled', agentId: fixture.agentId,
      enabled: true, status: 'active', config: {} } })
    const calls: CommsContactAgentRequest[] = []
    const scheduled = (answer: (request: CommsContactAgentRequest) => Promise<unknown>) => {
      const context = fixture.toolContext({ wake: false })
      return { ...context,
        actorContext: { ...context.actorContext, actionContext: { ...context.actorContext.actionContext,
          effectiveUserId: fixture.memberId, toolId: 'clients_tasks_read' } },
        runContext: { ...context.runContext, run: { triggerId: trigger.id } },
        clientsIdentityOperation: async (request: CommsContactAgentRequest) => {
          calls.push(request)
          return answer(request)
        },
      } as unknown as BuiltinToolRuntimeContext
    }
    try {
      const listed = await runClientsTasksReadTool(scheduled(async () => ({ tasks: [] })), { action: 'list' })
      assert.equal(listed.outputPreview, JSON.stringify({ tasks: [] }))
      assert.equal(calls[0]!.actorContext.actionContext.effectiveUserId, fixture.memberId,
        'the read goes to the API as the schedule’s creator')
      await assert.rejects(runClientsTasksReadTool(scheduled(async () => {
        throw new Error(CLIENTS_CARRIED_PERSON_REFUSED)
      }), { action: 'list' }), (error: unknown) => error instanceof Error
        && error.message === CLIENTS_CARRIED_PERSON_REFUSAL
        && (error as { requesterIdentityRefused?: boolean }).requesterIdentityRefused === true)
      const paused = await fixture.prisma.agentTrigger.findUniqueOrThrow({ where: { id: trigger.id },
        select: { status: true, enabled: true, healthReason: true } })
      assert.deepEqual(paused, { status: 'needs_reauthorization', enabled: false,
        healthReason: 'uoa_identity_unverifiable' })
      await assert.rejects(runClientsTasksReadTool(scheduled(async () => ({})), { action: 'create' }),
        /only reads next steps/, 'the read tool never carries a write')
    } finally {
      await fixture.prisma.queueJob.deleteMany({ where: {
        idempotencyKey: { startsWith: `trigger-health:${trigger.id}` } } })
      await fixture.prisma.agentTrigger.delete({ where: { id: trigger.id } })
    }
  })
})
