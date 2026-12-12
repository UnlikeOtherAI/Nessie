import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { canonicalExecutorPayload } from '@nessie/schemas'
import { captureHumanAuthorityReference } from '@nessie/runtime'
import { decodeExecutorT3Request, T3ExecutionInspectionSchema, T3_SOURCE_COMMIT, T3_EXECUTION_GRAPH_DOMAIN,
  t3ExecutionSigningBytes } from '@nessie/schemas/t3-session'
import { registerMcpT3LaunchGrantRoutes } from '../src/routes/mcp-agent-t3-launch-grants.js'
import { registerMcpEndpointRoutes } from '../src/routes/mcp-endpoint.js'
import type { RouteDeps } from '../src/routes/types.js'
import { generateAgentCredentialToken, verifyAgentAccessCredential } from '../src/services/mcp-agent/agent-credential.js'
import { seedT3EnvironmentWorld } from '../../packages/executor-manage/test/t3-environment-fixture.js'
import { createT3BrokerAuthorization } from '../../packages/executor-manage/src/t3-session/broker/authority.js'
import { exchangeExecutorT3Operations } from '../../packages/executor-manage/src/t3-session/broker/exchange.js'
import { cancelT3Relay } from '../../packages/executor-manage/src/t3-session/broker/reader.js'

const origin = 'https://api.nessie.test'
const encryptionKeyRing = 'paired-launch-isolated-fixture-key'
const launchName = 't3_session_rpc_orchestration_launchThread'
const sha = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex')
const databaseTest = process.env.DATABASE_URL ? test : test.skip

async function eventually<T>(read: () => Promise<T | null>, label: string): Promise<T> {
  const deadline = Date.now() + 30_000
  do {
    const value = await read()
    if (value) return value
    await delay(150)
  } while (Date.now() < deadline)
  throw new Error(`Timed out waiting for ${label}`)
}

// The device supplies a signed synthetic graph and records the real broker delivery.
// It never starts an engine, opens a provider process or executes a command.
databaseTest('human approval sponsors exactly one registered paired T3 delivery', { timeout: 120_000 }, async t => {
  const database = new URL(process.env.DATABASE_URL!)
  database.searchParams.set('connect_timeout', '15')
  database.searchParams.set('pool_timeout', '20')
  const client = (limit: string) => {
    const url = new URL(database)
    url.searchParams.set('connection_limit', limit)
    return new PrismaClient({ datasources: { db: { url: url.toString() } },
      transactionOptions: { timeout: 20_000, maxWait: 5_000 } })
  }
  // Seed through one socket, then give the MCP request and signed peer separate
  // database capacity so an inspection poll cannot starve the test recorder.
  const fixturePrisma = client('1')
  const world = await seedT3EnvironmentWorld(fixturePrisma).catch(async error => {
    await fixturePrisma.$disconnect()
    throw error
  })
  const prisma = fixturePrisma
  const appPrisma = client('4')
  const app = Fastify()
  let otherChannelId: string | undefined
  t.after(async () => {
    await app.close()
    if (otherChannelId) await prisma.channel.delete({ where: { id: otherChannelId } })
    await world.cleanup()
    await fixturePrisma.$disconnect()
    await appPrisma.$disconnect()
  })
  const owner = (await world.actorFor(world.holderId))!
  const staff = (await world.actorFor(world.adminId))!
  const identity = owner.actionContext.uoaIdentity!
  const connectionEpoch = 9007199254740993n
  const captureGeneration = 'capture:one'
  const target = { executorId: world.executorId, environmentId: world.environmentId }
  const expiresAt = new Date(Date.now() + 180_000)
  const admittedRootKey = randomUUID()
  const source = { ...target, organizationId: world.organizationId, teamId: world.teamId, userId: world.holderId,
    subject: identity.subject, externalOrgId: identity.organizationId!, externalTeamId: identity.teamId!,
    physicalRootKey: world.physicalRootKey, admittedRootKey, environmentIdentity: 'synthetic-environment',
    databaseIdentity: 'synthetic-database', executorRevision: 1, expiresAt }
  await prisma.executorPrivateAssignment.deleteMany({ where: { executorId: world.executorId, principalKind: 'user' } })
  await prisma.executorPrivateAssignment.createMany({ data: [world.holderId, world.adminId].map(userId => ({
    executorId: world.executorId, principalKind: 'user', userId, userUoaSubject: userId, role: 'admin',
  })) })
  await prisma.agent.update({ where: { id: world.agentId }, data: { teamId: world.teamId,
    toolPolicy: { coding_sessions_execute: true, [launchName]: true } } })
  await prisma.toolRegistryEntry.createMany({ data: ['coding_sessions_execute', launchName].map(toolId => ({
    organizationId: world.organizationId, scopeKey: 'builtin', toolId, builtin: true,
    label: toolId, description: toolId, overview: toolId,
  })) })
  const key = generateKeyPairSync('ed25519')
  const spki = key.publicKey.export({ type: 'spki', format: 'der' })
  const publicKey = spki.toString('base64')
  const keyId = sha(spki)
  await prisma.executor.update({ where: { id: world.executorId },
    data: { lastSeenAt: new Date(), machinePublicKey: spki.toString('base64url') } })
  await prisma.executorT3SourceRootAlias.create({ data: {
    executorId: world.executorId, admittedRootKey, physicalRootKey: world.physicalRootKey,
  } })
  const retainedIssuer = await prisma.executorT3ImportIssuer.create({ data: { ...source,
    id: randomUUID(), requestId: randomUUID(), publicKey, keyId, challenge: {}, challengeDigest: 'a'.repeat(64),
    approvedAt: new Date(), localProofDigest: 'b'.repeat(64),
  } })
  const retained = await prisma.executorT3ImportGrant.create({ data: { ...source, id: randomUUID(),
    requestId: randomUUID(), issuerEnrollmentId: retainedIssuer.id, captureGeneration, generation: randomUUID(),
    connectionEpoch, selection: { kind: 'whole_source' }, challenge: {}, challengeDigest: 'c'.repeat(64),
    challengeExpiresAt: expiresAt, humanAuthority: {}, sourceOwnerGeneration: 'synthetic-owner',
    localApprovalId: randomUUID(), localReceiptDigest: 'd'.repeat(64), localConsumptionId: randomUUID(),
    consumedAt: new Date(),
  } })
  const refreshSyntheticCaptureLease = () => prisma.executorT3ImportReadLease.create({ data: {
    id: randomUUID(), grantId: retained.id, tokenDigest: sha(randomUUID()), purpose: 'capture',
    threadIds: [], projectIds: [], humanAuthority: {},
    connectionEpoch, expiresAt: new Date(Date.now() + 55_000), localCheckedAt: new Date(),
  } })
  await refreshSyntheticCaptureLease()
  const generation = { pid: 1, startedAt: 'fixture-start', bootId: 'synthetic-boot' }
  const custody = { service: generation, controller: generation, supervisor: generation, runtime: generation,
    jobName: `Global\\NessieCustody-${'e'.repeat(64)}`, releaseDigest: 'f'.repeat(64), serviceImageDigest: '1'.repeat(64) }
  const issuer = await prisma.executorT3ExecutionIssuer.create({ data: {
    id: sha(randomUUID()), executorId: world.executorId, organizationId: world.organizationId, teamId: world.teamId,
    userId: world.holderId, humanAuthority: captureHumanAuthorityReference(owner), requestId: randomUUID(),
    keyId, publicKey, descriptor: { version: 1, executorId: world.executorId, pairedOrigin: origin, keyId, publicKey, custody },
    challenge: {}, challengeDigest: 'sha256:' + sha('fixture'), executorRevision: 1, connectionEpoch,
    expiresAt, approvedAt: new Date(), localProof: {}, localProofDigest: 'sha256:' + sha('fixture-proof'),
  } })
  await prisma.executorT3Environment.update({
    where: { executorId_environmentId: target },
    data: {
      inspectionRuntime: {
        captureGeneration, connectionEpoch: connectionEpoch.toString(), runtimeGeneration: 'synthetic-inspection',
        physicalRootKey: world.physicalRootKey, sourceRevision: T3_SOURCE_COMMIT,
      },
      inspectionRuntimeExpiresAt: expiresAt,
    },
  })
  const seedProgram = async () => {
    const token = generateAgentCredentialToken()
    const credential = await prisma.agentAccessCredential.create({ data: {
      tokenHash: sha(token), tokenPrefix: 'fixture', label: 'Synthetic paired program', tokenVersion: 0,
      organizationId: world.organizationId, teamId: world.teamId, projectId: world.projectId,
      userId: world.holderId, uoaIdentity: identity, scopes: ['coding_sessions_execute'], expiresAt,
    } })
    return { token, credential }
  }
  const primary = await seedProgram(), secondary = await seedProgram()
  const siblingProject = await prisma.project.create({ data: { organizationId: world.organizationId, name: 'Sibling project' } })
  const siblingTeam = await prisma.team.create({ data: { projectId: siblingProject.id, name: 'Sibling team',
    externalOrgId: identity.organizationId, externalTeamId: randomUUID() } })
  const authorizeUoa: RouteDeps['authorizeUoa'] = async () => ({ status: 'allowed', role: 'member',
    teamRoles: { [world.externalTeamId]: 'member' }, externalTeamIds: [world.externalTeamId] })
  const deps = { prisma: appPrisma, humanAuthority: world.admission, authorizeUoa,
    config: { mode: 'local', api: { publicUrl: origin, mcpAliasOrigins: [] } },
    encryptionKeyRing, requireActorContext: request => request.actorContext,
  } as RouteDeps
  app.addHook('preHandler', async (request, reply) => {
    if (request.headers.authorization?.startsWith('Bearer ')) {
      const verified = await verifyAgentAccessCredential(appPrisma, request.headers.authorization.slice(7), authorizeUoa)
      if (!verified.ok) return reply.code(401).send(verified)
      request.actorContext = verified.actorContext
      request.agentCredential = verified.credential
    } else if (request.headers['x-fixture-person'] === 'owner') request.actorContext = owner
    else if (request.headers['x-fixture-person'] === 'staff') request.actorContext = staff
  })
  registerMcpT3LaunchGrantRoutes(app, deps)
  registerMcpEndpointRoutes(app, deps)
  const settings = `/api/mcp/agent-access/credentials/${primary.credential.id}/t3-launch-grants`
  const browser = { 'x-fixture-person': 'owner' }
  const approval = { routeKey: world.routeKey, environmentId: world.environmentId, agentId: world.agentId, teamId: world.teamId }
  const staffAssignment = await prisma.executorPrivateAssignment.findUniqueOrThrow({
    where: { executorId_userId: { executorId: world.executorId, userId: world.adminId } },
  })
  assert.equal(staffAssignment.role, 'admin')
  const staffHeaders = { 'x-fixture-person': 'staff' }
  assert.equal((await app.inject({ method: 'GET', url: settings, headers: staffHeaders })).statusCode, 403)
  assert.equal((await app.inject({ method: 'POST', url: settings, headers: staffHeaders,
    payload: approval })).statusCode, 403)
  assert.equal((await app.inject({ method: 'POST', url: settings, headers: { authorization: `Bearer ${primary.token}` },
    payload: approval })).statusCode, 403)
  const allowed = await app.inject({ method: 'POST', url: settings, headers: browser, payload: approval })
  assert.equal(allowed.statusCode, 200, allowed.body)
  const grantId = allowed.json().data.id as string
  const reviewed = await app.inject({ method: 'GET', url: settings, headers: browser })
  assert.equal(reviewed.statusCode, 200, reviewed.body)
  assert.deepEqual(reviewed.json().data.grants, [{ id: grantId, environmentId: world.environmentId, agentId: world.agentId }])

  const launch = (commandId: string, token = primary.token, teamId = world.teamId) => app.inject({ method: 'POST', url: '/mcp',
    headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' },
    payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: `nessie_${launchName}`,
      arguments: { teamId, arguments: { ...target, commandId, input: { commandId, projectId: 'synthetic-project',
        threadId: 'synthetic-thread', title: 'Synthetic receipt only', modelSelection: { instanceId: 'codex', model: 'fixture' },
        runtimeMode: 'full-access', interactionMode: 'default', workspaceStrategy: { type: 'root' } },
      } } } },
  })
  await refreshSyntheticCaptureLease()
  const commandId = randomUUID()
  const response = Promise.resolve(launch(commandId))
  const inspection = await Promise.race([
    eventually(() => prisma.executorT3ExecutionInspection.findFirst({ where: target }), 'inspection'),
    response.then(reply => { throw new Error(`Launch returned before inspection: ${reply.body}`) }),
  ])
  const challenge = T3ExecutionInspectionSchema.parse(inspection.challenge)
  const { version, nonce, sourceRevision, targets, issuedAtMs, expiresAtMs, inspectionId, issuerKeyId, ...binding } = challenge
  assert.equal(inspectionId, inspection.id)
  assert.equal(issuerKeyId, keyId)
  const graph = { version, nonce, sourceRevision, targets, custody, issuedAtMs, expiresAtMs,
    binding: { ...binding, driver: 'codex', threadId: 'synthetic-thread', providerInstanceId: 'codex',
      continuationHomeKey: 'synthetic-continuation', historyHomeKey: 'synthetic-history', credentialBindingId: 'synthetic-binding' } }
  const payload = JSON.stringify(graph)
  await prisma.executorT3ExecutionGraph.create({ data: {
    ...target, id: sha(payload), issuerId: issuer.id, inspectionId, correlationId: challenge.correlationId,
    requestSha256: challenge.requestSha256, sourceRootKey: challenge.sourceRootKey, sourceGeneration: challenge.sourceGeneration,
    payload: graph, receipt: { domain: T3_EXECUTION_GRAPH_DOMAIN, payload, keyId,
      signature: sign(null, Buffer.from(t3ExecutionSigningBytes(T3_EXECUTION_GRAPH_DOMAIN, payload)), key.privateKey).toString('base64url') },
    expiresAt: new Date(Date.now() + 20_000),
  } })
  const sink: string[] = []
  const delivery = await Promise.race([
    eventually(() => prisma.executorT3Delivery.findFirst({ where: { ...target, commandId } }), 'broker delivery'),
    response.then(reply => { throw new Error(`Launch returned before delivery: ${reply.body}`) }),
  ])
  assert.equal(delivery.commandId, commandId)
  const savedRow = await prisma.operationReceipt.findUniqueOrThrow({
    where: {
      scopeKind_scopeId_operationKey: {
        scopeKind: 't3_paired_launch_occurrence',
        scopeId: `${target.executorId}:${target.environmentId}`,
        operationKey: commandId,
      },
    },
  })
  const savedPayload = (savedRow.payload ?? {}) as { triggerId: string }
  const saved = { triggerId: savedPayload.triggerId, deliveryId: savedRow.id!, requestDigest: savedRow.inputHash! }
  const trigger = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: saved.triggerId } })
  const occurrence = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: saved.deliveryId } })
  assert.equal(trigger.agentId, world.agentId)
  assert.equal(occurrence.source, 'explicit_human_start')
  assert.equal(occurrence.status, 'delivered')
  assert.equal(occurrence.triggerId, trigger.id)
  assert.deepEqual(occurrence.payload, { kind: 'paired_t3_launch', grantId, actorId: world.holderId,
    uoaSubject: identity.subject, credentialId: primary.credential.id, teamId: world.teamId,
    organizationId: world.organizationId, subjectId: world.environmentId, executorId: world.executorId,
    requestDigest: saved.requestDigest })
  const receipt = await prisma.executorT3CommandReceipt.findUniqueOrThrow({
    where: { executorId_environmentId_commandId: { ...target, commandId } },
  })
  assert.equal(receipt.state, 'prepared')
  assert.match(receipt.fingerprint, /^hmac-sha256:/)
  const relay = await prisma.executorT3Relay.findFirstOrThrow({ where: { ...target, commandId } })
  const authorization = createT3BrokerAuthorization({ prisma, humanAuthority: world.admission, publicOrigin: origin })
  const pullFromSink = async () => {
    const pull = { operation: 't3.operations.exchange', executorId: world.executorId,
      connectionEpoch: connectionEpoch.toString(), observedAt: new Date().toISOString(), frames: [], active: [], runtimes: [],
      inspectionRuntimes: [{ role: 'source-inspection', environmentId: world.environmentId,
        runtimeGeneration: challenge.runtimeGeneration, sourceRevision: T3_SOURCE_COMMIT,
        physicalRootKey: world.physicalRootKey, captureGeneration }],
    }
    const offered = await exchangeExecutorT3Operations({ prisma, encryptionKeyRing, authorization }, {
      ...pull, signature: sign(null, Buffer.from(canonicalExecutorPayload('nessie.executor.daemon.t3_operations.v1', pull)),
        key.privateKey).toString('base64url'),
    })
    for (const offer of offered.offers) sink.push(decodeExecutorT3Request(offer.request).commandId!)
  }
  await pullFromSink()
  assert.deepEqual(sink, [commandId])
  await cancelT3Relay({ prisma, encryptionKeyRing, authorization }, relay)
  assert.match((await response).body, /CODING_SESSION_OUTCOME_UNKNOWN/)

  assert.match((await launch(commandId)).body, /unknown/)
  assert.match((await launch(randomUUID(), secondary.token)).body, /CODING_SESSION_EXECUTION_UNAVAILABLE/)
  assert.match((await launch(randomUUID(), primary.token, siblingTeam.id)).body, /TEAM|team/)
  const inaccessible = await prisma.channel.create({ data: { organizationId: world.organizationId,
    projectId: world.projectId, teamId: world.teamId, label: 'Restricted sponsor room', slug: randomUUID(),
    type: 'standard', visibility: 'private' } })
  otherChannelId = inaccessible.id
  await prisma.agentBinding.deleteMany({ where: { agentId: world.agentId, channelId: world.channelId } })
  await prisma.agentBinding.create({ data: { agentId: world.agentId, channelId: inaccessible.id } })
  assert.match((await launch(randomUUID())).body, /CODING_SESSION_EXECUTION_UNAVAILABLE/)
  await prisma.agentBinding.deleteMany({ where: { agentId: world.agentId, channelId: inaccessible.id } })
  await prisma.agentBinding.create({ data: { agentId: world.agentId, channelId: world.channelId } })
  await refreshSyntheticCaptureLease()
  const pendingCommandId = randomUUID()
  const pending = Promise.resolve(launch(pendingCommandId))
  await eventually(() => prisma.executorT3ExecutionInspection.findFirst({ where: {
    ...target, challenge: { path: ['commandId'], equals: pendingCommandId },
  } }), 'second admitted inspection')
  assert.equal((await app.inject({ method: 'DELETE', url: `${settings}/${grantId}`, headers: browser })).statusCode, 200)
  assert.match((await pending).body, /CODING_SESSION_OUTCOME_UNKNOWN/)
  assert.ok((await prisma.t3PairedLaunchGrant.findUniqueOrThrow({ where: { id: grantId } })).revokedAt)
  const withdrawn = await app.inject({ method: 'GET', url: settings, headers: browser })
  assert.equal(withdrawn.statusCode, 200, withdrawn.body)
  assert.deepEqual(withdrawn.json().data.grants, [])
  assert.match((await launch(randomUUID())).body, /CODING_SESSION_EXECUTION_UNAVAILABLE/)
  await pullFromSink()
  assert.deepEqual(sink, [commandId])
  assert.equal(await prisma.executorT3Delivery.count({ where: target }), 1)
  assert.equal(await prisma.operationReceipt.count({
    where: { scopeKind: 't3_paired_launch_occurrence', status: grantId },
  }), 2)
  assert.equal(await prisma.run.count({ where: { agentId: world.agentId } }), 0)
  assert.equal(await prisma.executorT3Delivery.count({ where: { ...target, commandId: pendingCommandId } }), 0)
  t.diagnostic('Owner create 200, inspect 200, withdraw 200 and inspect after withdrawal empty.')
  t.diagnostic('Computer staff role admin could not inspect or approve (403). The paired program could not approve (403).')
  t.diagnostic('Two explicit Trigger receipts. One broker delivery and one signed sink offer. The later inspection was withdrawn before delivery.')
})
