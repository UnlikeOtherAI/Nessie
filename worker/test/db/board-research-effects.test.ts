import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { prepareBoardResearchCrm } from '../../src/run/board-research-crm.js'
import { dispatchBoardResearch } from '../../src/control/board-research-dispatch.js'
import { withRunExecutorFence, registerExecutorFence } from '../../src/run/execute/lifecycle.js'
import { authorizeToolExecution } from '../../src/run/execute/tool-authorization.js'
import { boardResearchFixture } from './board-research-fixture.js'

const complete = async () => ({ ok: true as const, answer: { kind: 'complete' as const,
  output: '{"recordId":"fixture-company"}', structured: { recordId: 'fixture-company' } } })

test('sponsored CRM keeps the actual agent and original sponsor, pins exact read-only descriptors and execution fences', async t => {
  const f = await boardResearchFixture(t)
  await f.company('One company')
  await dispatchBoardResearch(f.prisma, { organizationId: f.organization.id, triggerId: f.trigger.id }, f.authority.admission)
  const r = await f.running()
  const machine = structuredClone(r.actorContext)
  const crm = await prepareBoardResearchCrm(f.prisma, { actorContext: r.actorContext, runId: r.run.id }, f.authority.admission)
  assert.ok(crm)
  const person = crm.person({ externalOrgId: f.organization.externalOrgId!, externalTeamId: f.team.externalTeamId! })
  assert.ok('person' in person)
  assert.equal(person.person.userId, f.person.id)
  assert.equal(person.person.identity.assuranceCredentialId,
    f.authorization.origin.actionContext.uoaIdentity!.assuranceCredentialId)
  assert.deepEqual(r.actorContext, machine)
  assert.equal(r.actorContext.actor.actorType, 'agent')
  assert.equal(r.actorContext.actionContext.effectiveUserId, undefined)
  let calls = 0
  const call = { registryEntryId: f.tools[0]!.id, toolCallId: randomUUID(), tool: 'fixture_read', args: { id: 'company' } }
  await assert.rejects(crm.execute(call, async () => { calls++; return complete() }), /AUTHORITY_CHANGED/)
  await withRunExecutorFence(r.run.id, async () => {
    registerExecutorFence(r.run.id, r.token)
    const read = await crm.execute(call, async () => { calls++; return complete() })
    const receipt = await f.prisma.agentTicketWorkEffect.findUniqueOrThrow({ where: { id: read.effectId } })
    assert.equal(receipt.kind, 'read')
    assert.equal(receipt.state, 'observed')
    assert.equal(receipt.authorizationId, f.authorization.id)
    assert.deepEqual(receipt.authorizationSnapshot, f.authorization)
    assert.equal(receipt.agentId, f.researcher.id)
    assert.equal(receipt.providerRequestId, `${r.actorContext.actionContext.requestId}:${call.toolCallId}`)
    assert.equal((await crm.execute(call, complete)).effectId, read.effectId)
    await assert.rejects(crm.execute({ ...call, args: { id: 'another-company' } }, complete), /AUTHORITY_CHANGED/)
    const write = { registryEntryId: f.tools[1]!.id, toolCallId: randomUUID(), tool: 'fixture_note', args: { id: 'company' } }
    const saved = await crm.execute(write, async () => { calls++; return complete() })
    assert.equal((await crm.execute({ ...write, toolCallId: randomUUID() }, async () => { calls++; return complete() })).effectId,
      saved.effectId, 'a new invocation cannot duplicate a previously observed write intent')
    await f.prisma.run.update({ where: { id: r.run.id }, data: { executorToken: randomUUID() } })
    await assert.rejects(crm.execute({ ...call, toolCallId: randomUUID() }, complete), /AUTHORITY_CHANGED/)
  })
  assert.equal(calls, 2)
})

test('unknown transport retains intent across runs and task deletion, allows approved different readback, never repeats or advances', async t => {
  const f = await boardResearchFixture(t)
  const company = await f.company('Uncertain company')
  await f.company('Waiting company')
  const job = { organizationId: f.organization.id, triggerId: f.trigger.id }
  await dispatchBoardResearch(f.prisma, job, f.authority.admission)
  const r = await f.running()
  const crm = await prepareBoardResearchCrm(f.prisma, { actorContext: r.actorContext, runId: r.run.id }, f.authority.admission)
  assert.ok(crm)
  let writes = 0
  await withRunExecutorFence(r.run.id, async () => {
    registerExecutorFence(r.run.id, r.token)
    const write = { registryEntryId: f.tools[1]!.id, toolCallId: randomUUID(), tool: 'fixture_note', args: { id: 'company' } }
    await assert.rejects(crm.execute(write, async () => { writes++; throw new Error('Lost after provider accepted') }),
      /Lost after provider accepted/)
    await assert.rejects(crm.execute({ ...write, toolCallId: randomUUID() }, complete), /must not be repeated/)
    await crm.execute({ registryEntryId: f.tools[0]!.id, toolCallId: randomUUID(),
      tool: 'fixture_read', args: { id: 'company', receipt: write.toolCallId } }, complete)
    const effects = await f.prisma.agentTicketWorkEffect.findMany({ where: { workId: r.work.id } })
    assert.deepEqual(effects.map(effect => effect.state).sort(), ['observed', 'unknown'])
    assert.ok(effects.find(effect => effect.kind === 'write')!.argumentsHash)
    assert.equal(effects.find(effect => effect.kind === 'write')!.providerTool, 'fixture_note')
  })
  await f.prisma.run.update({ where: { id: r.run.id }, data: { status: 'failed', finishedAt: new Date() } })
  await f.prisma.task.delete({ where: { id: company.id } })
  assert.equal(await f.prisma.agentTicketWorkEffect.count({ where: { workId: r.work.id, state: 'unknown' } }), 1)
  await dispatchBoardResearch(f.prisma, job, f.authority.admission)
  assert.equal(await f.prisma.agentTicketWork.count({ where: { agentId: f.researcher.id } }), 0,
    'deleting the company does not erase the unresolved-effect ownership guard')
  assert.equal(writes, 1)
})


test('the board work actor cannot mutate another ticket or reach mail and delegation tools', async t => {
  const f = await boardResearchFixture(t)
  const first = await f.company('Owned company')
  const other = await f.company('Backlog company')
  await dispatchBoardResearch(f.prisma, { organizationId: f.organization.id, triggerId: f.trigger.id }, f.authority.admission)
  const r = await f.running()
  const task = await f.prisma.task.findFirstOrThrow({ where: { runId: r.run.id }, select: { id: true } })
  const context = { ...r.context, agent: f.researcher, task, boardResearchWorkId: r.work.id,
    ticketWorkScope: { taskId: first.id, standing: false } } as unknown as import('../../src/run/execute/types.js').RunContext
  for (const [name, args] of [['ticket_move', { ticketId: other.id }], ['ticket_checklist_apply', { ticketId: other.id }],
    ['clients_message_prepare', {}], ['delegate', {}]] as const) {
    const denied = await authorizeToolExecution(f.prisma, r.actorContext, context, name, args, randomUUID(),
      {} as never, { emitAudit: async () => undefined })
    assert.equal(denied.decision, 'deny')
  }
})
