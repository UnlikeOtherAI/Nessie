import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { acquireAgentToolPolicyLock } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { executorT3ToolOperations } from '@nessie/schemas/t3-session'
import { consumeCodingSessionActorGrant, readCodingSessionActorGrantStatus } from '../src/coding-session-actor-grants.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('persisted coding grants serialize consumption against revocation and re-read on the next pull', async t => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `Coding grants ${randomUUID()}` } })
  const operation = executorT3ToolOperations().find(op => op.method === 'vcs.listRefs')!
  const policy = { coding_sessions_read: true, [operation.name]: true }
  const agent = await prisma.agent.create({ data: { name: 'Synthetic grant subject', organizationId: org.id,
    toolPolicy: policy } })
  t.after(async () => {
    await prisma.agent.delete({ where: { id: agent.id } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.$disconnect()
  })
  for (const toolId of Object.keys(policy)) await prisma.toolRegistryEntry.create({ data: {
    organizationId: org.id, scopeKey: 'builtin', toolId, label: toolId, description: 'Synthetic policy fixture',
    overview: 'Synthetic policy fixture', builtin: true, handlerKind: 'builtin',
  } })
  // This fixture proves product grant storage/locking only, never UOA or source admission.
  const actor = { actor: { actorType: 'agent', actorId: agent.id },
    tenant: { organizationId: org.id, teamId: randomUUID() },
    actionContext: { agentId: agent.id, requestId: randomUUID() } } as AuthorizedActionContext
  const input = { scope: 'coding_sessions_read', method: 'vcs.listRefs' } as const
  let release!: () => void
  let admitted!: () => void
  const hold = new Promise<void>(resolve => { release = resolve })
  const ready = new Promise<void>(resolve => { admitted = resolve })
  const consuming = prisma.$transaction(async tx => {
    assert.equal(await consumeCodingSessionActorGrant(tx, actor, input), null)
    admitted()
    await hold
  })
  try {
    await Promise.race([ready, consuming.then(() => { throw new Error('Admission ended before the fence') })])
    // A competing transaction cannot acquire the canonical mutation lock.
    await prisma.$transaction(async tx => {
      const locks = await tx.$queryRaw<Array<{ locked: boolean }>>`
        SELECT pg_try_advisory_xact_lock(hashtextextended(${`${agent.id}:tool_policy`}, 0)) AS locked
      `
      assert.equal(locks[0]?.locked, false)
      assert.equal(await readCodingSessionActorGrantStatus(tx, actor, input), true,
        'source-held status never acquires the policy lock')
    })
  } finally { release(); await consuming }
  await prisma.$transaction(async tx => {
    await acquireAgentToolPolicyLock(tx, agent.id)
    await tx.agent.update({ where: { id: agent.id }, data: { toolPolicy: {} } })
  })
  assert.equal(await prisma.$transaction(tx => readCodingSessionActorGrantStatus(tx, actor, input)), false)
  await assert.rejects(prisma.$transaction(tx => consumeCodingSessionActorGrant(tx, actor, input)),
    { code: 'CODING_SESSION_ACTOR_GRANT_REQUIRED' })
})
