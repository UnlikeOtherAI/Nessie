import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient, type Prisma } from '@prisma/client'
import { AuthorizedActionContextSchema, executorCodingSessionOwnerKeyInput } from '@nessie/schemas'
import { capturePersistentCodingSource } from '../src/persistent-coding-source.js'
import { revokeCapturedUoaCredentials } from '../src/uoa-revocation-credentials.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('configured source revocation stops only withdrawn executor namespaces across separate batches', async t => {
  const db = new PrismaClient()
  const organization = await db.organization.create({ data: { externalOrgId: randomUUID() } })
  const user = await db.user.create({ data: { uoaSub: randomUUID() } })
  const queueIds: string[] = []
  const proofIds: string[] = []
  t.after(async () => {
    await db.executorCommand.deleteMany({ where: { binding: { executor: { organizationId: organization.id } } } })
    await db.executorAvailabilityCandidate.deleteMany({ where: { executorId: { in: (await db.executor.findMany({
      where: { organizationId: organization.id }, select: { id: true } })).map(row => row.id) } } })
    await db.executorBinding.deleteMany({ where: { executor: { organizationId: organization.id } } })
    await db.organization.delete({ where: { id: organization.id } })
    await db.queueJob.deleteMany({ where: { id: { in: queueIds } } })
    await db.uoaAssuranceCredential.deleteMany({ where: { id: { in: proofIds } } })
    await db.user.delete({ where: { id: user.id } })
    await db.$disconnect()
  })
  const project = await db.project.create({ data: { organizationId: organization.id, name: 'Product project' } })
  const team = await db.team.create({ data: { projectId: project.id, externalOrgId: organization.externalOrgId,
    externalTeamId: randomUUID() } })
  const agent = await db.agent.create({ data: { name: 'Product agent', organizationId: organization.id,
    teamId: team.id, ownerUserId: user.id } })
  const channel = await db.channel.create({ data: { organizationId: organization.id, projectId: project.id,
    teamId: team.id, label: 'Product room', slug: randomUUID() } })
  const thread = await db.thread.create({ data: { channelId: channel.id } })
  const executor = await db.executor.create({ data: { organizationId: organization.id, pairingOwnerUserId: user.id,
    pairingTeamId: team.id, label: 'Private machine', scopeKind: 'private', status: 'online' } })
  const revision = await db.executorCapabilityRevision.create({ data: { executorId: executor.id, revision: 1,
    descriptor: { codingSessions: { agents: ['claude'], allowedToolCount: 3,
      configDigest: `sha256:${'c'.repeat(64)}`, environmentNames: [], permissionMode: { claude: 'acceptEdits' },
      rootNames: ['product'], serverName: 'coding-sessions' } }, localPolicyDigest: 'fixture', signature: 'fixture' } })
  const proofs = await Promise.all([0, 1].map(() => db.uoaAssuranceCredential.create({ data: {
    id: randomUUID(), assuranceId: randomUUID(), subject: user.uoaSub!, organizationId: organization.externalOrgId!,
    teamId: team.externalTeamId!, tokenVersion: 1, expiresAt: new Date(Date.now() + 600_000),
    ciphertext: 'fixture', iv: 'fixture', authTag: 'fixture' } })))
  proofIds.push(...proofs.map(proof => proof.id))
  const identity = (index: number) => ({ subject: user.uoaSub!, organizationId: organization.externalOrgId!,
    teamId: team.externalTeamId!, tokenVersion: 1, assuranceCredentialId: proofs[index]!.id })
  const source = (index: number, configured: boolean): Prisma.InputJsonObject => JSON.parse(JSON.stringify(
    AuthorizedActionContextSchema.parse({ actor: { actorType: configured ? 'agent' : 'user',
      actorId: configured ? agent.id : user.id }, tenant: { organizationId: organization.id, teamId: team.id },
    actionContext: { requestId: 'original-executor-source', ...(configured ? { authorizerOrigin: {
      userId: user.id, organizationId: organization.id, teamId: team.id, uoaIdentity: identity(index),
    } } : { uoaIdentity: identity(index) }) } })))
  const makeSession = () => db.executorSession.create({ data: { executorId: executor.id,
    profile: 'workspace_sandbox', status: 'active' } })
  const [oldOnly, mixed, successor] = await Promise.all([makeSession(), makeSession(), makeSession()])
  const namespaceAgents = new Map<string, string>()
  for (const session of [oldOnly, mixed, successor]) {
    const owner = await db.agent.create({ data: { name: `Namespace ${session.id}`, organizationId: organization.id, teamId: team.id } })
    namespaceAgents.set(session.id, owner.id)
  }
  const key = (sessionId: string) => `sha256:${createHash('sha256').update(executorCodingSessionOwnerKeyInput(
    executor.id, { agentId: namespaceAgents.get(sessionId)!, actorUserId: user.id })).digest('hex')}`
  const bind = async (sessionId: string, index: number, configured: boolean) => {
    const message = await db.message.create({ data: { threadId: thread.id, role: 'user', userId: user.id, content: 'Product work' } })
    const run = await db.run.create({ data: { agentId: agent.id, threadId: thread.id, triggerMessageId: message.id } })
    const humanAuthority = source(index, configured)
    const handleDigest = randomUUID()
    await db.executorAvailabilityCandidate.create({ data: { executorId: executor.id, capabilityRevisionId: revision.id,
      actorUserId: user.id, agentId: namespaceAgents.get(sessionId)!, runId: run.id, operationKeys: ['mcp.call'],
      authorizationRevision: 1, handleDigest, consumedAt: new Date(), expiresAt: new Date(Date.now() + 30_000) } })
    const binding = await db.executorBinding.create({ data: { executorId: executor.id, sessionId,
      capabilityRevisionId: revision.id, runId: run.id, codingSessionOwnerKey: key(sessionId), operationKey: 'mcp.call', authorizationRevision: 1,
      fence: 1n, candidateHandleDigest: handleDigest, humanAuthority } })
    await db.$transaction(tx => capturePersistentCodingSource(tx, { executorId: executor.id,
      ownerKey: key(sessionId), actor: AuthorizedActionContextSchema.parse(humanAuthority) }))
    const job = await db.queueJob.create({ data: { topic: 'executor.command', payload: {} } })
    queueIds.push(job.id)
    const call = await db.toolCall.create({ data: { agentId: agent.id, runId: run.id,
      executorBindingId: binding.id, toolName: 'executor.mcp.call', inputSummary: 'Fixture', startedAt: new Date() } })
    return db.executorCommand.create({ data: { bindingId: binding.id, queueJobId: job.id,
      toolCallId: call.id, argumentDigest: 'fixture', state: 'accepted', humanAuthority } })
  }
  const commands = await Promise.all([bind(oldOnly.id, 0, true), bind(mixed.id, 0, true),
    bind(mixed.id, 1, false), bind(successor.id, 1, false)])
  const first = new Date()
  await db.$transaction(tx => revokeCapturedUoaCredentials(tx, [proofs[0]!.id], first))
  const states = async () => Promise.all([oldOnly, mixed, successor].map(session =>
    db.executorSession.findUniqueOrThrow({ where: { id: session.id } }).then(row => row.status)))
  assert.deepEqual(await states(), ['stopped', 'active', 'active'])
  const closes = () => db.executorCodingSessionCloseRequest.findMany({ where: { executorId: executor.id } })
  assert.deepEqual((await closes()).map(row => row.ownerKey), [key(oldOnly.id)])
  assert.equal((await closes())[0]!.reason, 'access_revoked')
  await db.$transaction(tx => revokeCapturedUoaCredentials(tx, [proofs[0]!.id], first))
  assert.equal((await closes()).length, 1, 'delivery retries preserve a single open close')
  for (const [index, command] of commands.entries()) {
    const row = await db.executorCommand.findUniqueOrThrow({ where: { id: command.id } })
    assert.equal(row.cancelRequestedAt?.getTime() ?? null, index < 2 ? first.getTime() : null)
  }
  assert.equal((await db.executor.findUniqueOrThrow({ where: { id: executor.id } })).status, 'online')
  let release!: () => void
  let acquired!: () => void
  const held = new Promise<void>(resolve => { acquired = resolve })
  const gate = new Promise<void>(resolve => { release = resolve })
  const daemon = db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`executor:${executor.id}`}, 0))`
    await tx.executor.update({ where: { id: executor.id }, data: { lastSeenAt: new Date() } })
    acquired()
    await gate
  }, { timeout: 15_000 })
  await held
  try {
    // A daemon already owns this lock before consuming credential custody. Revocation must never wait on it.
    await db.$transaction(async tx => {
      await tx.$executeRaw`SET LOCAL statement_timeout = '3000ms'`
      await revokeCapturedUoaCredentials(tx, [proofs[1]!.id], new Date())
    })
  } finally { release(); await daemon }

  assert.deepEqual(await states(), ['stopped', 'stopped', 'stopped'])
  assert.deepEqual((await closes()).map(row => row.ownerKey).sort(),
    [key(oldOnly.id), key(mixed.id), key(successor.id)].sort())
  assert.equal(await db.organizationMember.count({ where: { organizationId: organization.id } }), 0)
  assert.equal(await db.teamMember.count({ where: { teamId: team.id } }), 0)
})
