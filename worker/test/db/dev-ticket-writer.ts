import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { devT3ChoiceId, DevT3Client } from '@nessie/mcp-manage'
import { reserveTicketWriter, ticketWriterFence } from '@nessie/executor-manage'
import { runDevThread } from '../../src/run/dev-thread-tools.js'
import { readWriter } from '../../src/run/dev-ticket-writer.js'
import type { TicketWorkspace } from '../../src/run/dev-ticket-workspace.js'
import { seedTicketWork, newTask, ticketWorkToolContext } from './ticket-work-fixture.js'

type Seed = Awaited<ReturnType<typeof seedTicketWork>>
type Ctx = ReturnType<typeof ticketWorkToolContext>
export function fixtureRoute(seed: Seed, environmentId: string, machineId: string): TicketWorkspace {
  return { organizationId: seed.organizationId, teamId: seed.teamId, projectId: seed.projectId, environmentId,
    machineId, t3ProjectId: 'demo', revision: randomUUID(), providers: ['codex'], installed: ['node'],
    isolation: 'dedicated_branch_only', publisherTokenFile: '/unavailable', ticketOrigin: 'https://nessie.works',
    repository: { repositoryId: '987', repository: 'demo/app', host: 'forge.example', provider: 'forgejo',
      publisher: 'ticket-bot', draft: true, base: 'main' } }
}
export const fixtureStart = (seed: Seed, taskId: string, environmentId: string) => ({
  taskId, environmentId, t3ProjectId: 'demo', title: 'Check the fixture', requestKey: randomUUID(),
  message: 'Read the fixture.', role: 'implementer', workspaceStrategy: { type: 'worktree' },
  modelSelection: { choiceId: devT3ChoiceId({ ...seed, environmentId, encryption: 'dev-fixture' }, 'codex'),
    model: 'fixture', options: [{ id: 'effort', value: 'high' }] },
  selectionReason: 'Check the access boundary.', observedAt: '2000-01-01T00:00:00.000Z',
})
export const fixtureRead = (name: string) => name === 't3_project_read' ? {
  id: 'demo', repositoryIdentity: { locator: { source: 'git-remote', remoteUrl: 'git@forge.example:demo/app.git' } },
} : name === 'orchestrator_capabilities' ? { providers: [{ providerInstanceId: 'codex', driverKind: 'codex',
  models: [{ id: 'fixture', options: [{ id: 'effort', values: ['high'] }] }], canRunChildTask: true,
  constraints: [] }] } : null

export async function replayWriter(seed: Seed, ctx: Ctx, taskId: string, environmentId: string,
  grant: (enabled: boolean) => Promise<unknown>) {
  const { prisma } = ctx
  const machine = await prisma.executor.create({ data: { organizationId: seed.organizationId,
    pairingTeamId: seed.teamId, pairingOwnerUserId: seed.editorId, label: 'Isolated', scopeKind: 'organization',
    status: 'online', lastSeenAt: new Date(), devKind: 'team', profiles: ['workspace_sandbox'], devSettings: { maxSessions: 1 } } })
  await prisma.devEnvironment.update({ where: { id: environmentId }, data: { machineId: machine.id } })
  const route = fixtureRoute(seed, environmentId, machine.id)
  const routes = async () => [route]
  const seen = new Set<string>()
  let lost = true
  let credentialDigest = 'first'
  const calls: string[] = []
  const client = new DevT3Client(async (tool, args) => {
    calls.push(tool)
    const read = fixtureRead(tool)
    if (read) return { isError: false, content: [], structuredContent: read }
    assert.equal(tool, 't3_thread_launch')
    assert.equal(args.runtimeMode, 'approval-required')
    assert.deepEqual(args.modelSelection, { instanceId: 'codex', model: 'fixture', options: [{ id: 'effort', value: 'high' }] })
    assert.deepEqual(args.workspaceStrategy, { type: 'worktree', startFromOrigin: true, baseRef: 'origin/main',
      branch: 'nessie/' + taskId + '/' + ctx.actorContext.actionContext.ticketWorkId })
    seen.add(String(args.clientRequestId))
    if (lost) { lost = false; throw new Error('transport closed after acceptance') }
    return { isError: false, content: [], structuredContent: { threadId: 'remote-thread', projectId: 'demo',
      status: 'running', runId: 'run', modelSelection: args.modelSelection } }
  }, async () => {})
  const connect = async () => ({ client, credentialDigest })
  const args = fixtureStart(seed, taskId, environmentId)
  const start = (extra = {}) => runDevThread('dev_thread_start', { ...args, ...extra }, ctx, connect, routes)
  await assert.rejects(start({ modelSelection: { ...args.modelSelection, model: 'missing' } }), /model_unconfirmed/)
  await assert.rejects(start({ modelSelection: { ...args.modelSelection, options: [{ id: 'effort', value: 'low' }] } }),
    /effort_unsupported/)
  assert.ok(!calls.includes('t3_thread_launch'))
  await assert.rejects(start(), /unreachable/)
  assert.equal(seen.size, 1)
  const id = [...seen][0]!
  const reserved = await readWriter(prisma, id)
  assert.ok(reserved && !reserved.sessionId)
  await assert.rejects(start({ modelSelection: { ...args.modelSelection, model: 'different' } }), /another request/)
  credentialDigest = 'replacement'
  await assert.rejects(start(), /earlier sign-in/)
  credentialDigest = 'first'
  const original = await prisma.run.findUniqueOrThrow({ where: { id: ctx.run.id } })
  await prisma.run.update({ where: { id: original.id }, data: { status: 'completed' } })
  const resumed = await prisma.run.create({ data: { threadId: original.threadId, agentId: seed.agentId,
    ticketWorkId: original.ticketWorkId, triggerId: seed.triggerId, status: 'running' } })
  ctx.run.id = resumed.id
  const [one, two] = await Promise.all([start(), start({ observedAt: new Date().toISOString() })])
  assert.deepEqual(one, two)
  assert.equal(seen.size, 1)
  assert.deepEqual(await start(), one)
  assert.equal(await prisma.devThreadLink.count({ where: { taskId } }), 1)
  const fence = await ticketWriterFence(prisma, original.ticketWorkId!)
  assert.ok(fence)
  assert.equal(await prisma.$transaction(tx => reserveTicketWriter(tx, { ...fence, id: randomUUID(),
    requestKey: randomUUID(), machineId: machine.id, source: 'native', intent: {} })), false)
  const live = await readWriter(prisma, id)
  assert.equal(live?.sessionId, 'remote-thread')
  assert.equal(live?.observed, null)
  assert.equal(live?.intent.effort, 'high')
  await assert.rejects(start({ taskId: (await newTask(prisma, seed)).id }), /No access/)
  await grant(false)
  await assert.rejects(runDevThread('dev_thread_read', { sessionId: id }, ctx, connect, routes), /No access/)
  await grant(true)
  await assert.rejects(start(), /grant changed/)
  await prisma.devEnvironment.update({ where: { id: environmentId }, data: { machineId: null } })
}
