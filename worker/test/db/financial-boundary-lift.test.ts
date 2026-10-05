import assert from 'node:assert/strict'

import { PrismaClient } from '@prisma/client'
import { fingerprintMcpToolDescriptor } from '@nessie/mcp-manage'
import { attributionFromActorContext, BUILTIN_TOOL_DEFINITIONS, type ToolCatalog } from '@nessie/runtime'
import { APPROVAL_ACTIONS } from '@nessie/schemas'
import { FinancialBoundaryPermanentError, updateAgentRecord, writeAgentFinancialBoundary } from '@nessie/team-admin'

import { createCatalogDispatch } from '../../src/run/execute/catalog-dispatch.js'
import { authorizeToolExecution, type ToolAuthorizationContext } from '../../src/run/execute/tool-authorization.js'
import type { RunContext } from '../../src/run/execute/types.js'
import { buildMcpToolset } from '../../src/run/mcp-toolset.js'
import { runAgentUpdateTool } from '../../src/run/pa-tools/agent-config.js'
import { hashJsonValue } from '../../src/run/tool-util.js'
import {
  actorFor, authFor, boundaryAudits, contextFor, deniedOutput, quietHooks, runFor, seedBoundary, type BoundarySeed,
} from './financial-boundary-fixture.js'
import { runDatabaseTest } from './support.js'

/**
 * What cannot lift the drafts-only boundary, row by row
 * (docs/standards/financial-boundary.md → "What cannot lift it"), against
 * real rows: each case builds the situation that would let the call through —
 * a rule, a grant, standing consent, an approval, a prepared button — and
 * asserts the call is refused with the boundary's reason, recorded, and never
 * turned into an approval. Removing the confinement from
 * `authorizeToolExecution` turns each of these red.
 */

const POST_CHARGE = { body: { amount: 120_000 }, method: 'POST', url: 'https://pay.example.test/v1/charges' }

const authorize = (
  prisma: PrismaClient,
  s: BoundarySeed,
  context: RunContext,
  toolName: string,
  args: Record<string, unknown>,
  auth: ToolAuthorizationContext,
  actorContext = actorFor(s),
) => authorizeToolExecution(prisma, actorContext, context, toolName, args, `call-${toolName}`, auth, quietHooks)

const assertRefused = async (
  prisma: PrismaClient,
  decision: Awaited<ReturnType<typeof authorizeToolExecution>>,
  runId: string,
  target: string,
) => {
  assert.equal(decision.decision, 'deny', 'the call is refused')
  assert.ok(decision.decision === 'deny')
  const output = deniedOutput(decision.result)
  assert.equal(output.type, 'tool_denied')
  assert.equal(output.reason, 'financial_boundary')
  assert.match(output.message, /drafts only/)
  const audits = await boundaryAudits(prisma, runId)
  assert.ok(audits.some((row) => (row.metadata as { target?: string }).target === target),
    `a boundary.denied row names ${target}`)
  assert.equal(await prisma.approvalRequest.count({ where: { runId } }), 0, 'no approval is ever opened')
}

runDatabaseTest('a policy allow rule at every scope does not lift the boundary', async (t) => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const s = await seedBoundary(prisma, t, { draftsOnly: true })
  const scopes = [
    ['organization', s.organizationId], ['project', s.projectId], ['team', s.teamId], ['channel', s.homeId],
    ['agent', s.agentId], ['tool', 'http_fetch'], ['user', s.ownerId],
  ] as const
  for (const [scope, scopeId] of scopes) {
    await prisma.policyRule.create({ data: {
      action: 'invoke', createdBy: s.ownerId, effect: 'allow', organizationId: s.organizationId, priority: 0,
      resourceType: 'tool', scope, scopeId, bindings: { create: [{ actorId: '*', actorType: 'role' }] },
    } })
  }
  const run = await runFor(prisma, s)
  const context = await contextFor(prisma, s, run.id)
  assert.equal(context.run.financialBoundary, 'drafts_only', 'the run resolves its agent\'s boundary')

  const decision = await authorize(prisma, s, context, 'http_fetch', POST_CHARGE, authFor(s, run.messageId,
    ['http_fetch']))
  await assertRefused(prisma, decision, run.id, 'pay.example.test')
  const read = await authorize(prisma, s, context, 'http_fetch', { url: 'https://pay.example.test/v1/balance' },
    authFor(s, run.messageId, ['http_fetch']))
  assert.equal(read.decision, 'allow', 'a read under the same rules still runs')
})

runDatabaseTest('the agent\'s toolPolicy and a ToolGrant expose a tool the boundary still refuses', async (t) => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const s = await seedBoundary(prisma, t, { draftsOnly: true })
  const run = await runFor(prisma, s)
  const context = await contextFor(prisma, s, run.id)

  // A builtin, granted outright.
  const toolPolicy = { task_set_create: true }
  await prisma.agent.update({ where: { id: s.agentId }, data: { toolPolicy } })
  const builtin = await authorize(prisma, s, context, 'task_set_create', { name: 'Pay every supplier' },
    authFor(s, run.messageId, ['task_set_create'], { toolPolicy }))
  await assertRefused(prisma, builtin, run.id, 'Create Task Set')

  // A connector tool, exposed by an explicit, fingerprinted grant.
  const catalog = await prisma.mcpCatalogEntry.create({ data: {
    authConfig: { method: 'none' }, authMethod: 'none', createdBy: s.ownerId, description: 'Payments provider',
    defaultTransportConfig: { transport: 'http', url: 'https://mcp.payments.example.test/mcp' }, label: 'Payments',
    name: `payments-${s.agentId}`, organizationId: s.organizationId, protocol: 'http', status: 'published',
  } })
  const instance = await prisma.mcpServerInstance.create({ data: {
    catalogEntryId: catalog.id, installedBy: s.ownerId, lifecycleState: 'active', organizationId: s.organizationId,
    requiresExplicitToolGrant: true, scopeId: s.organizationId, scopeType: 'organization',
  } })
  const descriptor = { description: 'Refund a captured payment.', inputSchema: { type: 'object', properties: {} } }
  const entry = await prisma.toolRegistryEntry.create({ data: {
    ...descriptor, handlerKind: 'mcp', label: 'Refund payment', mcpInstanceId: instance.id,
    metadata: { requiresExplicitGrant: true }, organizationId: s.organizationId, overview: descriptor.description,
    scopeKey: instance.id, toolId: `mcp:${instance.id}:refund_payment`, transportConfig: { toolName: 'refund_payment' },
  } })
  await prisma.toolGrant.create({ data: {
    agentId: s.agentId, source: 'agent_override', state: 'allowed', toolId: entry.id,
    config: { descriptorFingerprint: fingerprintMcpToolDescriptor({
      annotations: {}, ...descriptor, name: 'refund_payment', outputSchema: null,
    }) },
  } })
  const actorContext = actorFor(s)
  const toolset = await buildMcpToolset(prisma, s.organizationId, null, actorContext,
    { agentId: s.agentId, agentKind: 'shared', channelId: s.homeId },
    attributionFromActorContext(actorContext, { agentId: s.agentId, agentKind: 'shared', runId: run.id }),
    { secretResolver: { resolve: async () => null } })
  const exposed = toolset.entries.find((candidate) => candidate.registryEntryId === entry.id)
  assert.ok(exposed, 'the grant exposes the connector tool to this agent')
  assert.equal(exposed.financialEffect, null, 'its stored descriptor claims no read')
  const connector = await authorize(prisma, s, context, exposed.exposedName, { paymentId: 'pay_123' },
    authFor(s, run.messageId, [], {
      mcpEntries: toolset.entries, mcpToolNames: new Set([exposed.exposedName]),
      unregisteredToolNames: new Set([exposed.exposedName]),
    }))
  await assertRefused(prisma, connector, run.id, 'Refund payment (Payments)')
})

runDatabaseTest('standing consent set to proceed is read after the boundary has refused', async (t) => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  // No builtin commits money yet, so one that would is simulated: a calendar
  // write with no guests, which standing consent always lets proceed.
  const calendar = BUILTIN_TOOL_DEFINITIONS.find((tool) => tool.id === 'calendar_event_create')
  assert.ok(calendar)
  calendar.moneyEffect = 'commit'
  t.after(() => { delete calendar.moneyEffect })
  const s = await seedBoundary(prisma, t, { draftsOnly: true })
  const run = await runFor(prisma, s)
  const context = await contextFor(prisma, s, run.id)
  const toolPolicy = { calendar_event_create: true }

  const decision = await authorize(prisma, s, context, 'calendar_event_create',
    { end: '2026-10-06T09:30:00Z', start: '2026-10-06T09:00:00Z', title: 'Pay the supplier' },
    authFor(s, run.messageId, ['calendar_event_create'], { toolPolicy }))
  await assertRefused(prisma, decision, run.id, 'Create Event')
  assert.equal(await prisma.message.count({
    where: { threadId: s.threadId, metadata: { path: ['card', 'kind'], equals: 'allowed_by_rule' } },
  }), 0, 'standing consent never ran: no allowed-by-rule receipt')
})

/** A rule that asks a person before `http_fetch` runs: what would open an approval. */
const requireApproval = (prisma: PrismaClient, s: BoundarySeed) => prisma.policyRule.create({ data: {
  action: 'invoke', conditions: { requiresApproval: true }, createdBy: s.ownerId, effect: 'allow',
  organizationId: s.organizationId, priority: 0, resourceType: 'tool', scope: 'tool', scopeId: 'http_fetch',
  bindings: { create: [{ actorId: '*', actorType: 'role' }] },
} })

runDatabaseTest('a refused call never opens an approval for a person to press', async (t) => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const s = await seedBoundary(prisma, t, { draftsOnly: true })
  await requireApproval(prisma, s)
  const run = await runFor(prisma, s)
  const decision = await authorize(prisma, s, await contextFor(prisma, s, run.id), 'http_fetch', POST_CHARGE,
    authFor(s, run.messageId, ['http_fetch']))
  await assertRefused(prisma, decision, run.id, 'pay.example.test')
})

runDatabaseTest('a resumed approval proof for the same call does not lift it', async (t) => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const s = await seedBoundary(prisma, t, { draftsOnly: true })
  await requireApproval(prisma, s)
  const suspended = await runFor(prisma, s)

  // An approval decided for this exact call — as if pressed before the agent
  // was made drafts only — and the continuation that carries its proof.
  const proof = `proof-${suspended.id}`
  const approval = await prisma.approvalRequest.create({ data: {
    action: APPROVAL_ACTIONS.toolInvoke, agentId: s.agentId, argsHash: hashJsonValue(POST_CHARGE),
    channelId: s.homeId, continuationToken: proof, expiresAt: new Date(Date.now() + 3_600_000),
    organizationId: s.organizationId,
    reason: 'Approved before the agent was made drafts only.', requesterId: s.agentId, runId: suspended.id,
    status: 'approved', toolCallId: 'call-http_fetch', toolName: 'http_fetch',
  } })
  const continuation = await runFor(prisma, s, { continuationOfRunId: suspended.id })
  const actorContext = actorFor(s, { approval: { approvalId: approval.id, approvalProof: proof } })
  const resumed = await authorize(prisma, s, await contextFor(prisma, s, continuation.id), 'http_fetch',
    POST_CHARGE, authFor(s, continuation.messageId, ['http_fetch']), actorContext)
  await assertRefused(prisma, resumed, continuation.id, 'pay.example.test')
  const after = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: approval.id } })
  assert.equal(after.proofConsumedAt, null, 'the proof is never spent on a refused call')
})

runDatabaseTest('a prepared card button\'s call goes through the same refusal', async (t) => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const s = await seedBoundary(prisma, t, { draftsOnly: true })
  const run = await runFor(prisma, s)
  const context = await contextFor(prisma, s, run.id)
  let executed = false
  const dispatch = createCatalogDispatch({
    authorize: (name, args, callId, options = {}) => authorizeToolExecution(prisma, actorFor(s), context, name, args,
      callId, { ...authFor(s, run.messageId, ['http_fetch']), ...options }, quietHooks),
    // A prepared call bypasses model schema activation, so the catalog is never read.
    catalog: {} as ToolCatalog,
    canonical: (name, args) => ({ args, name }),
    dispatchArgs: (_name, supplied) => supplied,
    executeAuthorized: async () => {
      executed = true
      return { inputSummary: '', output: 'charged', success: true }
    },
    isPreparedCall: () => true,
    normalizeToolName: (name) => name,
  })
  const prepared = await dispatch.prepareTool('http_fetch', POST_CHARGE, 'prepared_card')
  assert.equal(prepared.kind, 'execute')
  assert.ok(prepared.kind === 'execute')
  const result = await prepared.execute()
  assert.equal(executed, false, 'the pressed button\'s call never ran')
  assert.equal(deniedOutput(result).reason, 'financial_boundary')
  assert.equal((await boundaryAudits(prisma, run.id)).length, 1)
})

runDatabaseTest('nothing writes the boundary back: the generic update, the Designer and the database', async (t) => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const s = await seedBoundary(prisma, t, { draftsOnly: true })
  const boundary = async () => (await prisma.agent.findUniqueOrThrow({ where: { id: s.agentId } })).financialBoundary

  // The Designer's agent_update: its strict schema refuses the key outright.
  await assert.rejects(runAgentUpdateTool({} as never, { agentId: s.agentId, financialBoundary: 'none' }),
    /financialBoundary|[Uu]nrecognized/)
  // The generic update's writer copies named fields only, so a smuggled key is inert.
  const updated = await updateAgentRecord(prisma, s.agentId, { organizationId: s.organizationId, userId: s.ownerId },
    { financialBoundary: 'none', name: 'Bookkeeper (renamed)', organizationId: s.organizationId } as never)
  assert.equal(updated?.name, 'Bookkeeper (renamed)')
  assert.equal(updated?.financialBoundary, 'drafts_only')
  // The one writer refuses, and the database refuses any other source.
  await assert.rejects(writeAgentFinancialBoundary(prisma, { agentId: s.agentId, boundary: 'none' }),
    FinancialBoundaryPermanentError)
  await assert.rejects(
    prisma.$executeRaw`UPDATE agents SET financial_boundary = 'none' WHERE id = ${s.agentId}::uuid`,
    /FINANCIAL_BOUNDARY_PERMANENT/,
  )
  assert.equal(await boundary(), 'drafts_only')
  assert.deepEqual(await writeAgentFinancialBoundary(prisma, { agentId: s.agentId, boundary: 'drafts_only' }),
    { changed: false }, 'turning it on again changes nothing')
})
