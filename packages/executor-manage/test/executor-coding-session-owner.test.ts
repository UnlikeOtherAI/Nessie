import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import {
  assertExecutorMcpCallAllowed,
  executorCodingSessionOwnerKey,
} from '../src/executor-coding-session-owner.js'
import {
  assertExecutorCommandBindingCurrent,
  createExecutorCommand,
  pollExecutorCommand,
  readExecutorCommandResult,
} from '../src/index.js'
import {
  launchLocalApps,
  leaseTestPrisma,
  seedLeaseWorld,
  type LeaseWorld,
  type LeaseWorldOptions,
} from './lease-fixture.js'

/**
 * The private-executor rule for the coding-sessions bridge
 * (docs/plans/2026-09-22-executor-local-apps/coding-sessions.md §1 and §5),
 * against real rows: an `mcp.call` to the bridge is made only on a private
 * executor, for a binding made for the person who paired it, and its payload
 * carries exactly that binding's owner — the consumed candidate's agent and
 * person. Refused where the command is created, and again where the daemon
 * collects it.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip
const secret = 'coding-session-owner-test-secret'

const withWorld = async (options: LeaseWorldOptions, run: (world: LeaseWorld) => Promise<void>): Promise<void> => {
  const prisma = leaseTestPrisma()
  const world = await seedLeaseWorld(prisma, { codingSessions: true, ...options })
  try {
    await run(world)
  } finally {
    try { await world.cleanup() } finally { await prisma.$disconnect() }
  }
}

/** The holder's launch, and the binding its `mcp.call`s (or its `mcp.tools` listings) are made on. */
const launchedCall = async (world: LeaseWorld, operationKey: 'mcp.call' | 'mcp.tools' = 'mcp.call') => {
  const launch = await launchLocalApps(world)
  const binding = launch.bindings.find((entry) => entry.operationKey === operationKey)
  assert.ok(binding)
  return { bindingId: binding.bindingId, runId: launch.run.id }
}

/** One command made the way the worker makes it: a ToolCall and a queue job, then the protocol record. */
const createCommand = async (
  world: LeaseWorld,
  input: { bindingId: string; payload: Record<string, unknown>; runId: string },
): Promise<string> => {
  const toolCall = await world.prisma.toolCall.create({ data: {
    agentId: world.agentId, executorBindingId: input.bindingId, inputSummary: 'executor_mcp_call',
    runId: input.runId, startedAt: new Date(), toolName: 'executor_mcp_call',
  } })
  const queueJob = await world.prisma.queueJob.create({ data: {
    idempotencyKey: `lease-test:${world.executorId}:${randomUUID()}`, payload: {}, status: 'processing',
    topic: 'executor.command',
  } })
  const commandId = randomUUID()
  await world.prisma.$transaction((tx) => createExecutorCommand(tx, {
    actorContext: world.holderContext,
    bindingId: input.bindingId, commandId, encryptionSecret: secret, expiresAt: new Date(Date.now() + 60_000),
    payload: input.payload, queueJobId: queueJob.id, toolCallId: toolCall.id,
  }))
  return commandId
}

const bridgeCall = { server: 'coding-sessions', tool: 'session_list' }

const refusedWith = (code: string, message?: RegExp) => (error: unknown) => {
  const refusal = error as { code?: string; message?: string }
  assert.equal(refusal.code, code)
  if (message) assert.match(refusal.message ?? '', message)
  return true
}

// The same vectors as the schemas' owner-key text test and the executor's
// daemon test: the control plane and the daemon must derive one key, on every OS.
const VECTOR = {
  executorId: '00000000-0000-4000-8000-000000000801',
  owner: { agentId: '00000000-0000-4000-8000-000000000802', actorUserId: '00000000-0000-4000-8000-000000000803' },
  contextId: 'ticket:00000000-0000-4000-8000-000000000901:00000000-0000-4000-8000-000000000902',
}

test('the control plane derives the owner key with and without a ticket context', () => {
  assert.equal(
    executorCodingSessionOwnerKey(VECTOR.executorId, VECTOR.owner),
    'sha256:8b525e6e91d92c5ccdddcd9d9956f71fa0438b1b29371c92103c743f1fe5689c',
    'without a context, the key every existing session already has',
  )
  assert.equal(
    executorCodingSessionOwnerKey(VECTOR.executorId, { ...VECTOR.owner, contextId: VECTOR.contextId }),
    'sha256:bf37fb2ab3d3d9b845cce071a239f1676a5c1bd29fbd1f7e6805781e04b50187',
  )
})

test('UUID and payload context cannot fabricate original execution authority', () => {
  const runId = randomUUID()
  const authority = (owner: { actorUserId: string; agentId: string; contextId?: string }) => ({
    codingSessionsServer: 'coding-sessions',
    executor: { pairingOwnerUserId: VECTOR.owner.actorUserId, scopeKind: 'private' as const },
    operationKey: 'mcp.call',
    owner,
  })
  const withContext = { ...VECTOR.owner, contextId: VECTOR.contextId }
  assert.throws(() => assertExecutorMcpCallAllowed(authority(withContext), { args: bridgeCall,
    owner: withContext, runId }),
    refusedWith('EXECUTOR_CODING_SESSIONS_OWNER_ONLY'))
  assert.throws(() => assertExecutorMcpCallAllowed(authority(VECTOR.owner), { args: bridgeCall,
    owner: VECTOR.owner, runId }),
    refusedWith('EXECUTOR_CODING_SESSIONS_OWNER_ONLY'))
  for (const [pinned, stamped] of [
    [VECTOR.owner, withContext],
    [withContext, VECTOR.owner],
    [withContext, { ...VECTOR.owner, contextId: `ticket:${randomUUID()}:${randomUUID()}` }],
    [withContext, { ...withContext, extra: true }],
  ] as const) {
    assert.throws(
      () => assertExecutorMcpCallAllowed(authority(pinned), { args: bridgeCall, owner: stamped, runId }),
      refusedWith('EXECUTOR_CODING_SESSIONS_OWNER_ONLY'),
      JSON.stringify(stamped),
    )
  }
})

dbTest('the pairing owner of a private executor drives the bridge, stamped with the binding’s own owner', async () => {
  await withWorld({ pairingOwner: 'holder', scope: 'private' }, async (world) => {
    const { bindingId, runId } = await launchedCall(world)
    const current = await world.prisma.$transaction((tx) => assertExecutorCommandBindingCurrent(tx, bindingId))
    assert.deepEqual(current.owner, { actorUserId: world.holderId, agentId: world.agentId }, 'from the consumed candidate')

    const owner = { actorUserId: world.holderId, agentId: world.agentId }
    const commandId = await createCommand(world, { bindingId, payload: { args: bridgeCall, owner, runId }, runId })
    const envelope = await pollExecutorCommand(world.prisma, secret, world.executorId)
    assert.equal(envelope?.commandId, commandId)
    assert.deepEqual(envelope?.payload, { args: bridgeCall, owner, runId }, 'delivered with the owner, under the digest')
  })
})

dbTest('an owner that is not the binding’s, a missing one, or one on another server never becomes a command', async () => {
  await withWorld({ pairingOwner: 'holder', scope: 'private' }, async (world) => {
    const { bindingId, runId } = await launchedCall(world)
    const owner = { actorUserId: world.holderId, agentId: world.agentId }
    for (const payload of [
      { args: bridgeCall, runId },
      { args: bridgeCall, owner: { actorUserId: world.memberId, agentId: world.agentId }, runId },
      { args: bridgeCall, owner: { ...owner, extra: true }, runId },
      // A context names ticket work its binding would have to pin; a launch pins none.
      { args: bridgeCall, owner: { ...owner, contextId: `ticket:${randomUUID()}:${randomUUID()}` }, runId },
      { args: { server: 'kelpie', tool: 'navigate' }, owner, runId },
    ]) {
      await assert.rejects(createCommand(world, { bindingId, payload, runId }), refusedWith('EXECUTOR_COMMAND_PAYLOAD_INVALID'))
    }
    assert.equal(await world.prisma.executorCommand.count({ where: { bindingId } }), 0)
    // Any other program is called without an owner, as it always was.
    await createCommand(world, { bindingId, payload: { args: { server: 'kelpie', tool: 'navigate' }, runId }, runId })
    assert.equal(await world.prisma.executorCommand.count({ where: { bindingId } }), 1)
  })
})

for (const [label, options, message] of [
  ['an organisation executor, even to the person who paired it', { pairingOwner: 'holder', scope: 'organization' }, /private executor/],
  ['a project executor, even to the person who paired it', { pairingOwner: 'holder', scope: 'project' }, /private executor/],
  ['a private executor, to anyone but the person who paired it', { pairingOwner: 'admin', scope: 'private' }, /someone else/],
] as const) {
  dbTest(`the bridge is refused on ${label}`, async () => {
    await withWorld(options, async (world) => {
      const { bindingId, runId } = await launchedCall(world)
      const payload = { args: bridgeCall, owner: { actorUserId: world.holderId, agentId: world.agentId }, runId }
      await assert.rejects(
        createCommand(world, { bindingId, payload, runId }),
        refusedWith('EXECUTOR_CODING_SESSIONS_OWNER_ONLY', message),
      )
      // Whatever it is called with: the reserved name is always the bridge's.
      await assert.rejects(
        createCommand(world, { bindingId, payload: { args: bridgeCall, runId }, runId }),
        refusedWith('EXECUTOR_CODING_SESSIONS_OWNER_ONLY'),
      )
      assert.equal(await world.prisma.executorCommand.count({ where: { bindingId } }), 0)
      // Every other program on the machine stays reachable.
      await createCommand(world, { bindingId, payload: { args: { server: 'kelpie', tool: 'navigate' }, runId }, runId })
    })
  })
}

dbTest('listing the bridge’s catalog meets the same rule, and a listing never carries an owner', async () => {
  const listing = { args: { server: 'coding-sessions' } }
  await withWorld({ pairingOwner: 'admin', scope: 'private' }, async (world) => {
    const { bindingId, runId } = await launchedCall(world, 'mcp.tools')
    await assert.rejects(
      createCommand(world, { bindingId, payload: { ...listing, runId }, runId }),
      refusedWith('EXECUTOR_CODING_SESSIONS_OWNER_ONLY', /someone else/),
      'listing it would start the owner’s bridge for someone else',
    )
    // Every other program's catalog stays readable.
    await createCommand(world, { bindingId, payload: { args: { server: 'kelpie' }, runId }, runId })
  })
  await withWorld({ pairingOwner: 'holder', scope: 'private' }, async (world) => {
    const { bindingId, runId } = await launchedCall(world, 'mcp.tools')
    await createCommand(world, { bindingId, payload: { ...listing, runId }, runId })
    const owner = { actorUserId: world.holderId, agentId: world.agentId }
    await assert.rejects(
      createCommand(world, { bindingId, payload: { ...listing, owner, runId }, runId }),
      refusedWith('EXECUTOR_COMMAND_PAYLOAD_INVALID'),
    )
  })
})

dbTest('a command made while the rule held is refused as the daemon collects it once it no longer does', async () => {
  await withWorld({ pairingOwner: 'holder', scope: 'private' }, async (world) => {
    const { bindingId, runId } = await launchedCall(world)
    const owner = { actorUserId: world.holderId, agentId: world.agentId }
    const commandId = await createCommand(world, { bindingId, payload: { args: bridgeCall, owner, runId }, runId })
    await world.prisma.executor.update({ where: { id: world.executorId }, data: { pairingOwnerUserId: world.adminId } })

    assert.equal(await pollExecutorCommand(world.prisma, secret, world.executorId), null, 'nothing is delivered')
    const result = await readExecutorCommandResult(world.prisma, secret, commandId)
    assert.equal(result?.code, 'EXECUTOR_CODING_SESSIONS_OWNER_ONLY')
    assert.equal(result?.success, false)
    assert.match(String(result?.message), /only that person can drive them/)
  })
})
