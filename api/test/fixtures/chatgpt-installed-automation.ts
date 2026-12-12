import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { PersonalAutomationAuthorizationStatusSchema, PersonalInferenceRunSnapshotSchema } from '@nessie/schemas'
import { verifyInstalledAccounting } from './chatgpt-installed-accounting.js'
import { waitForInstalledFixture, type InstalledChatgptServer } from './chatgpt-installed-server.js'

const id = z.string().uuid(), timeoutMs = z.number().int().min(100).max(120_000).optional()
export const InstalledAutomationOperations = [
  z.object({ operation: z.literal('automation-create'), agentId: id }).strict(),
  z.object({ operation: z.literal('automation-status'), triggerId: id }).strict(),
  z.object({ operation: z.literal('automation-authorize'), triggerId: id, authorize: z.boolean(),
    expectedRevision: z.number().int().nonnegative() }).strict(),
  z.object({ operation: z.literal('automation-fire'), triggerId: id }).strict(),
  z.object({ operation: z.literal('automation-result'), runId: id,
    expected: z.enum(['confirmed', 'denied']), timeoutMs }).strict(),
] as const
type Operation = z.infer<typeof InstalledAutomationOperations[number]>

/** Real owner endpoints and worker roots. No host inventory, grant or attempt is seeded. */
export const createInstalledAutomationJourney = (server: InstalledChatgptServer, agents: Map<string, string>) => {
  const triggers = new Set<string>(), roots = new Map<string, string>()
  const run = async (input: Operation) => {
    if (input.operation === 'automation-create') {
      const threadId = agents.get(input.agentId)
      if (!threadId) throw new Error('Agent is outside this installed fixture')
      const thread = await server.prisma.thread.findUniqueOrThrow({ where: { id: threadId } })
      const trigger = z.object({ id }).parse(await server.ownerRequest({ method: 'POST',
        url: `/api/v1/workflows/agents/${input.agentId}/triggers`, payload: { type: 'scheduled', name: 'Private fixture schedule',
          targetChannelId: thread.channelId, targetThreadId: threadId, enabled: true,
          nextRunAt: '2099-01-01T00:00:00.000Z', config: { cron: '0 0 1 1 *', timezone: 'UTC',
            prompt: 'Answer the private fixture owner directly.' } } }))
      triggers.add(trigger.id)
      return { triggerId: trigger.id, threadId }
    }
    if (input.operation === 'automation-result') {
      let triggerId = roots.get(input.runId)
      if (!triggerId && server.resumed) {
        const original = await server.prisma.run.findFirst({ where: { id: input.runId,
          trigger: { name: 'Private fixture schedule',
            agent: { ownerUserId: server.publicScope.ownerUserId, visibility: 'private', systemManaged: false } },
          thread: { channel: { organizationId: server.publicScope.organizationId, teamId: server.publicScope.teamId } },
        }, select: { triggerId: true } })
        triggerId = original?.triggerId ?? undefined
        if (triggerId) roots.set(input.runId, triggerId)
      }
      if (!triggerId) throw new Error('Run is outside this installed fixture')
      return waitForInstalledFixture(async () => {
        const run = await server.prisma.run.findFirstOrThrow({ where: { id: input.runId, triggerId,
          agent: { ownerUserId: server.publicScope.ownerUserId, visibility: 'private' },
          thread: { channel: { organizationId: server.publicScope.organizationId, teamId: server.publicScope.teamId } },
        } })
        const attempts = await server.prisma.localInferenceAttempt.findMany({ where: { runId: run.id } })
        if (input.expected === 'denied') {
          if (run.status !== 'failed') return null
          assert.equal(attempts.length, 0)
          assert.equal(await server.prisma.tokenLedgerEvent.count({ where: { runId: run.id } }), 0)
          server.assertNoDeploymentCalls()
          return { runId: run.id, denied: true, attempts: 0, ledgerEvents: 0, deploymentCalls: 0 }
        }
        const evidence = await verifyInstalledAccounting(server, { run, attempts }, 'confirmed')
        if (!evidence) return null
        const pin = PersonalInferenceRunSnapshotSchema.parse(run.personalInferenceSnapshot)
        assert.equal(pin.personalAuthority.origin.kind, 'background')
        if (pin.personalAuthority.origin.kind !== 'background') throw new Error('Unexpected foreground origin')
        assert.equal(pin.personalAuthority.origin.automationId, triggerId)
        return { runId: run.id, attempts: attempts.length, usageTokens: evidence.usageTokens, inferenceFee: 0,
          authorizationRevision: pin.personalAuthority.origin.authorizationRevision,
          backgroundConsentRevision: pin.personalAuthority.origin.backgroundConsentRevision, deploymentCalls: 0 }
      }, input.timeoutMs)
    }
    if (!triggers.has(input.triggerId) && server.resumed) {
      const original = await server.prisma.agentTrigger.findFirst({ where: { id: input.triggerId,
        name: 'Private fixture schedule',
        agent: { ownerUserId: server.publicScope.ownerUserId, visibility: 'private', systemManaged: false },
        targetChannel: { organizationId: server.publicScope.organizationId, teamId: server.publicScope.teamId },
      }, select: { id: true } })
      if (original) triggers.add(original.id)
    }
    if (!triggers.has(input.triggerId)) throw new Error('Automation is outside this installed fixture')
    const url = `/api/v1/workflows/triggers/${input.triggerId}`
    if (input.operation === 'automation-status') return PersonalAutomationAuthorizationStatusSchema.parse(
      await server.ownerRequest({ method: 'GET', url: `${url}/personal-inference-authorization` }))
    if (input.operation === 'automation-authorize') return z.object({ revision: z.number().int(),
      authorized: z.boolean() }).strict().parse(await server.ownerRequest({ method: 'POST',
      url: `${url}/personal-inference-authorization`, payload: {
        authorize: input.authorize, expectedRevision: input.expectedRevision,
      } }))
    const fired = z.object({ runId: id }).parse(await server.ownerRequest({ method: 'POST', url: `${url}/fire`,
      payload: { dedupeKey: randomUUID() } }))
    roots.set(fired.runId, input.triggerId)
    return fired
  }
  return { run }
}
