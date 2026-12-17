import { randomUUID } from 'node:crypto'

import { Prisma, type PrismaClient } from '@prisma/client'
import {
  defineInternalEvent,
  FINANCE_RESEARCH_REQUESTED_EVENT as FINANCE,
  InternalEventDeliveryPayloadSchema,
  registerInternalEventFixture,
} from '@nessie/schemas'
import { createAgentTrigger } from '@nessie/team-admin'

import type { InternalEventFireHooks, InternalEventFireInput } from '../../src/control/internal-event-hooks.js'

// The finance example as a feature would install and fire it
// (docs/standards/internal-events.md → "How to add an event"), and a second
// entry of the same shape whose recheck a test can steer: a request it
// withdraws is skipped at the fire and cancelled at run start, and a result
// it takes is handed to the test. Not a test file itself: `test:db` globs
// `*.test.ts`.

export { FINANCE }

/** Requests the withdrawable fixture treats as withdrawn, and the results its source received. */
export const withdrawn = new Set<string>()
export const received: Array<{ deliveryId: string; triggerId: string; runId: string; result: unknown }> = []

export const WITHDRAWABLE = defineInternalEvent({
  ...FINANCE,
  name: 'finance.research_withdrawable',
  labelKey: 'internalEvents.finance.research_withdrawable.label',
  descriptionKey: 'internalEvents.finance.research_withdrawable.description',
  description: 'Wakes the agent for a research request the finance team may withdraw.',
  purpose: 'finance.research_withdrawable',
})

const withdrawableHooks: InternalEventFireHooks = {
  recheck: async (_tx, context) => context.fire.subject && withdrawn.has(context.fire.subject.key)
    ? { kind: 'skip', reason: 'request_withdrawn' }
    : { kind: 'ok', facts: {} },
  onResult: async (_tx, input) => {
    received.push({ deliveryId: input.delivery.id, triggerId: input.delivery.triggerId, runId: input.runId, result: input.result })
  },
}

/** The finance shape woken in one thread rather than one per request: where its trigger reports (D1). */
export const FIXED_DIGEST = defineInternalEvent({
  ...FINANCE,
  name: 'finance.research_digest',
  labelKey: 'internalEvents.finance.research_digest.label',
  descriptionKey: 'internalEvents.finance.research_digest.description',
  description: 'Wakes the agent in its one finance thread.',
  purpose: 'finance.research_digest',
  threads: 'fixed',
})

export const registerFinanceFixtures = (): void => {
  registerInternalEventFixture(FINANCE)
  registerInternalEventFixture(WITHDRAWABLE, { fire: withdrawableHooks })
  registerInternalEventFixture(FIXED_DIGEST)
}

export const INSTRUCTIONS = { general: 'Research the question, then answer with event_result_submit.' }

export const seedFinance = async (prisma: PrismaClient) => {
  const suffix = randomUUID()
  const owner = await prisma.user.create({ data: { displayName: 'Ondrej', email: `ie-fire-${suffix}@example.test` } })
  const organization = await prisma.organization.create({ data: { name: `ie-fire-${suffix}` } })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, role: 'owner', userId: owner.id } })
  const project = await prisma.project.create({ data: { name: `Finance ${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: `Finance ${suffix}`, projectId: project.id } })
  const channel = await prisma.channel.create({
    data: {
      label: 'research', slug: `research-${suffix}`, visibility: 'public',
      organization: { connect: { id: organization.id } },
      project: { connect: { id: project.id } },
      team: { connect: { id: team.id } },
    },
  })
  const agent = await prisma.agent.create({ data: { name: `Analyst ${suffix.slice(0, 6)}`, organizationId: organization.id } })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
  const install = async (event: string) => {
    const trigger = await createAgentTrigger(prisma, agent.id, {
      config: { event, instructions: INSTRUCTIONS },
      name: `Research (${event})`,
      targetChannelId: channel.id,
      type: 'event',
    }, { authorUserId: owner.id })
    if (!trigger) throw new Error(`seedFinance: ${event} was not installed`)
    return trigger.id
  }
  return {
    organizationId: organization.id,
    ownerId: owner.id,
    projectId: project.id,
    teamId: team.id,
    channelId: channel.id,
    agentId: agent.id,
    financeTriggerId: await install(FINANCE.name),
    withdrawableTriggerId: await install(WITHDRAWABLE.name),
    cleanup: async () => {
      await prisma.$executeRaw(Prisma.sql`
        DELETE FROM queue_jobs
        WHERE payload->>'organizationId' = ${organization.id}
           OR payload->'actorContext'->'tenant'->>'organizationId' = ${organization.id}`)
      await prisma.organization.deleteMany({ where: { id: organization.id } })
      await prisma.user.deleteMany({ where: { id: owner.id } })
    },
  }
}
export type FinanceSeed = Awaited<ReturnType<typeof seedFinance>>

/** A research request fired as the finance feature would fire it. */
export const researchRequest = (
  s: FinanceSeed,
  input: { requestId?: string; title?: string; dedupeKey?: string; event?: string } = {},
): InternalEventFireInput => {
  const requestId = input.requestId ?? randomUUID()
  const title = input.title ?? 'Q3 variance'
  return {
    event: input.event ?? FINANCE.name,
    organizationId: s.organizationId,
    scope: null,
    subject: { key: requestId, label: `Research: ${title}` },
    dedupeKey: input.dedupeKey ?? randomUUID(),
    payload: {
      requestId,
      correlationId: `fin-${requestId.slice(0, 8)}`,
      brief: { title, question: 'Why did the margin fall in September?', constraints: ['Use the ledger only'] },
      briefPageId: null,
    },
    summary: { requestId, correlationId: `fin-${requestId.slice(0, 8)}` },
  }
}

export const deliveriesOf = async (prisma: PrismaClient, triggerId: string) =>
  (await prisma.agentTriggerDelivery.findMany({ where: { triggerId }, orderBy: { createdAt: 'asc' } }))
    .map((row) => ({ ...row, envelope: InternalEventDeliveryPayloadSchema.parse(row.payload) }))

/** The job a started run was queued with: its actor context is what the run acts as. */
export const runJobOf = async (prisma: PrismaClient, runId: string) => {
  const job = await prisma.queueJob.findFirstOrThrow({
    where: { topic: 'run.execute', payload: { path: ['runId'], equals: runId } },
    select: { payload: true },
  })
  return job.payload as {
    actorContext: {
      actor: { actorId: string; actorType: string }
      actionContext: Record<string, unknown>
      tenant: { organizationId: string }
    }
    interactive?: boolean
    messageId: string
    runId: string
    threadId: string
  }
}
