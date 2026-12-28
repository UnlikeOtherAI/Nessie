import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeExecutorT3Routing, decodeExecutorT3ToolInput, executorT3ToolOperations,
  decodeExecutorT3LaneReply, requestTargets, T3_SOURCE_COMMIT, type ExecutorT3ToolRequest } from '@nessie/schemas/t3-session'
import { snapshotT3ToolRequest, t3CodingSessionToolResult,
  t3LaunchReconciliationToolResult } from '../src/t3-session/broker/tool-codec.js'
import { t3ToolLaunchIdentity } from '../src/t3-session/broker/tool-launch-identity.js'
import { unknownT3Launch } from '../src/t3-session/broker/launch-receipt-evidence.js'
import { codingSessionToolScope } from '../src/coding-session-tool-adapter.js'
import { createT3CodingSessionToolGateway, createT3FiniteReadGateway, type T3CodingSessionToolGatewayServices }
  from '../src/t3-session/broker/tool-gateway.js'
import { AuthorizedActionContextSchema, captureActorAuthorityReference } from '@nessie/schemas'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { prepareT3BrokerExecution } from '../src/t3-session/broker/inspection-create.js'
import { consumeT3PairedLaunchOrigin } from '../src/t3-session/authorization/paired-launch-origin.js'
import { readT3ActorToolGrantStatus } from '../src/t3-session/authorization/actor-tool-grant.js'
import type { T3BrokerDeps } from '../src/t3-session/broker/exchange.js'
import type { T3CredentialDb } from '../src/t3-session/authorization/credential-store.js'
import { consumeT3LaunchOrigin, readT3LaunchOrigin } from '../src/t3-session/authorization/launch-origin.js'

const routing = decodeExecutorT3Routing({ transportVersion: 1, protocolVersion: 2, sourceRevision: T3_SOURCE_COMMIT,
  executorId: 'c27efe19-cb5e-45a1-8c0c-cf6dd4ed7fa1', environmentId: 'prostředí/原文',
  connectionEpoch: '9007199254740993', runtimeGeneration: 'held:graph', correlationId: 'broker:call', relayOrdinal: 0 })
const operation = executorT3ToolOperations().find(row => row.method === 'orchestration.getThreadTitles')!
const request = () => decodeExecutorT3ToolInput(operation, { executorId: routing.executorId,
  environmentId: routing.environmentId, input: { threadIds: ['vlákno/原文', 'mcp:český/2'] } })

// These are codec/serialization fixtures. Synthetic routing never proves actor,
// source, runtime or native authority, and no callback grants access here.
test('tool request retains original identifiers and order under broker-owned routing', () => {
  const source = request()
  assert.deepEqual(requestTargets(source), [
    { kind: 'thread', id: 'vlákno/原文', scope: 'existing' },
    { kind: 'thread', id: 'mcp:český/2', scope: 'existing' },
  ])
  const decoded = snapshotT3ToolRequest(operation, source, routing)
  assert.equal(decoded.method, 'orchestration.getThreadTitles')
  assert.deepEqual(decoded.input, source.input)
  assert.equal(decoded.environmentId, 'prostředí/原文')
  assert.equal(decoded.connectionEpoch, '9007199254740993')
  assert.equal(decoded.correlationId, 'broker:call')
  assert.notEqual(decoded.input, source.input)
})

test('tool request rejects substituted operations, input routing and wrong environments', () => {
  assert.throws(() => snapshotT3ToolRequest({ ...operation, method: 'orchestration.getThreadProjection' },
    request(), routing), /T3_TOOL_OPERATION_MISMATCH/u)
  assert.throws(() => snapshotT3ToolRequest(operation,
    { ...request(), runtimeGeneration: 'caller-chosen' } as ExecutorT3ToolRequest, routing), /T3_UNKNOWN_FIELD/u)
  assert.throws(() => snapshotT3ToolRequest(operation,
    { ...request(), environmentId: 'other' } as ExecutorT3ToolRequest, routing), /T3_DELIVERY_FENCED/u)
})

test('projected finite tool replies keep original correlation and enforce the shared UTF-8 ceiling', () => {
  const reply = (title: string) => decodeExecutorT3LaneReply({ ...routing, kind: 'result',
    method: 'orchestration.getThreadTitles', result: { 'vlákno/原文': title } })
  const result = t3CodingSessionToolResult(reply('Původní název'))
  assert.equal(result.isError, false)
  assert.equal(JSON.parse(result.content[0]!.text).correlationId, routing.correlationId)
  const oversized = t3CodingSessionToolResult(reply('字'.repeat(50_000)))
  assert.equal(oversized.isError, true)
  assert.equal(oversized.content[0]!.text.includes('字'), false)
})

test('production gateway cannot advertise streams or dispatch a caller-added operation', async () => {
  // Deliberately no services: these negative paths must refuse before admission
  // or database access. This fixture never asserts positive actor authority.
  const gateway = createT3CodingSessionToolGateway({} as T3CodingSessionToolGatewayServices)
  const unsupported = executorT3ToolOperations().find(row => row.method === 'projects.readFile')!
  const names = gateway.boundTools
  assert.equal(names.has(unsupported.name), false)
  assert.equal(names.has('t3_session_rpc_orchestration_subscribeThread'), false)
  const callerCopy = names as Set<string>
  callerCopy.add(unsupported.name)
  assert.equal(gateway.boundTools.has(unsupported.name), false)
  const reply = await gateway.execute({} as AuthorizedActionContext, unsupported, request(), {})
  assert.equal(reply.isError, true)
  assert.equal(JSON.parse(reply.content[0]!.text).error, 'CODING_SESSION_OPERATION_UNBOUND')
})

test('production gateway cancels before service access and does not echo malformed input', async () => {
  const gateway = createT3CodingSessionToolGateway({} as T3CodingSessionToolGatewayServices)
  const actor = { tenant: { teamId: 'synthetic-selected-team' } } as AuthorizedActionContext
  const cancelled = await gateway.execute(actor, operation, request(), { signal: AbortSignal.abort() })
  assert.equal(JSON.parse(cancelled.content[0]!.text).error, 'CODING_SESSION_CALL_CANCELLED')
  const malformed = await gateway.execute(actor, operation,
    { ...request(), runtimeGeneration: 'private-should-not-echo' } as ExecutorT3ToolRequest, {})
  assert.equal(malformed.isError, true)
  assert.equal(malformed.content[0]!.text.includes('private-should-not-echo'), false)
})

test('UI constructor retains reads only and cannot manufacture an MCP grant', async () => {
  const services = {} as T3CodingSessionToolGatewayServices
  const ui = createT3FiniteReadGateway(services)
  const mcp = createT3CodingSessionToolGateway(services)
  const launchName = 't3_session_rpc_orchestration_launchThread'
  assert.equal(mcp.boundTools.has(launchName), true)
  assert.equal(ui.boundTools.has(launchName), false)
  assert.deepEqual(ui.boundTools, new Set([...mcp.boundTools].filter(name => name !== launchName)))
  const actor = { actor: { actorType: 'user', actorId: routing.executorId },
    tenant: { teamId: routing.executorId }, actionContext: { agentCredentialId: routing.executorId } } as
    unknown as AuthorizedActionContext
  const denied = await ui.execute(actor, operation, request(), {})
  assert.equal(denied.isError, true)
  assert.equal(JSON.parse(denied.content[0]!.text).error, 'CODING_SESSION_READ_UNAVAILABLE')
  // Neither constructor receives a successful injected authority or a DB stub.
  const cancelled = await ui.execute(actor, operation, request(), { signal: AbortSignal.abort() })
  assert.equal(JSON.parse(cancelled.content[0]!.text).error, 'CODING_SESSION_CALL_CANCELLED')
})

const launchOperation = executorT3ToolOperations().find(row => row.method === 'orchestration.launchThread')!
const launchArgs = () => ({ executorId: routing.executorId, environmentId: routing.environmentId,
  commandId: 'command:spustit/原文', input: {
    commandId: 'command:spustit/原文', projectId: 'project:原文', threadId: 'thread:原文',
    title: 'Původní vlákno', modelSelection: { instanceId: 'codex', model: 'fixture-model' },
    runtimeMode: 'full-access', interactionMode: 'default', workspaceStrategy: { type: 'root' },
    initialMessage: { messageId: 'message:原文', text: 'spusť původní příkaz', attachments: [] },
  } })

test('launch uses original codec, execute policy and complete original target extraction', () => {
  const args = launchArgs()
  const decoded = decodeExecutorT3ToolInput(launchOperation, args)
  assert.equal(launchOperation.receipt, 'durable-command-or-delivery')
  assert.equal(launchOperation.annotations.readOnlyHint, false)
  assert.equal(codingSessionToolScope(launchOperation, decoded), 'coding_sessions_execute')
  assert.deepEqual(decoded.input, args.input)
  assert.deepEqual(requestTargets(decoded), [
    { kind: 'thread', id: 'thread:原文', scope: 'create' },
    { kind: 'project', id: 'project:原文', scope: 'existing' },
  ])
  assert.deepEqual(snapshotT3ToolRequest(launchOperation, decoded, routing).input, args.input)
  const reuse = decodeExecutorT3ToolInput(launchOperation, { ...args, input: { ...args.input,
    reuseExistingThread: true,
    workspaceStrategy: { type: 'existing_worktree', worktreePath: 'C:/workspace/原文', branch: 'větev' },
  } })
  assert.deepEqual(requestTargets(reuse), [
    { kind: 'thread', id: 'thread:原文', scope: 'existing' },
    { kind: 'project', id: 'project:原文', scope: 'existing' },
    { kind: 'workspace', id: 'C:/workspace/原文', scope: 'resolve' },
  ])
  for (const invalid of [
    { ...args, commandId: undefined }, { ...args, commandId: 'different-command' },
    { ...args, retry: false }, { ...args, disposition: 'unrecorded' },
    { ...args, readerId: routing.executorId }, { ...args, correlationId: 'replacement-attempt' },
    { ...args, origin: 'human' }, { ...args, runtimeGeneration: 'caller-runtime' },
    { ...args, input: { ...args.input, provenance: { actorId: 'pretend-owner' } } },
    { ...args, input: { ...args.input, publicKey: 'pretend-native-key' } },
  ]) assert.throws(() => decodeExecutorT3ToolInput(launchOperation, invalid), /T3_TOOL_INPUT_REJECTED/)
})

test('recorded launch serialization distinguishes an expired inspection from unknown execution', () => {
  const decoded = snapshotT3ToolRequest(launchOperation,
    decodeExecutorT3ToolInput(launchOperation, launchArgs()), routing)
  assert.ok(decoded.method === 'orchestration.launchThread')
  assert.ok(decoded.commandId)
  const expired = t3LaunchReconciliationToolResult({ outcome: 'not_dispatched',
    reason: 'inspection_expired', retry: 'start_new_command',
    commandId: decoded.commandId, correlationId: decoded.correlationId })
  assert.equal(expired.isError, true)
  assert.deepEqual(JSON.parse(expired.content[0]!.text), {
    error: 'CODING_SESSION_INSPECTION_EXPIRED', outcome: 'not_dispatched',
    reason: 'inspection_expired', retry: 'start_new_command',
    commandId: decoded.commandId, correlationId: decoded.correlationId,
  })
  const evidence = { state: 'provider_observed' as const, sourceSequence: '9007199254740991',
    providerObservationRef: 'provider:observation/原文' }
  for (const unknown of [unknownT3Launch(decoded, 'pending', evidence),
    unknownT3Launch(decoded, 'transport_unavailable')]) {
    const reply = t3LaunchReconciliationToolResult(unknown)
    assert.equal(reply.isError, true)
    const result = JSON.parse(reply.content[0]!.text)
    assert.equal(result.outcome, 'unknown')
    assert.equal(result.error, 'CODING_SESSION_OUTCOME_UNKNOWN')
    assert.equal(result.commandId, decoded.commandId)
    assert.equal(result.correlationId, decoded.correlationId)
    assert.deepEqual(result.evidence, unknown.outcome === 'unknown' ? unknown.evidence : null)
    assert.deepEqual(result.statusRead, { method: 'orchestration.getThreadProjection',
      input: { threadId: 'thread:原文' } })
    assert.equal(result.retry, 'reconcile_same_command')
    assert.equal('reply' in result, false)
  }
  const noThread = unknownT3Launch({ ...decoded, input: { ...decoded.input, threadId: undefined } }, 'reply_unavailable')
  assert.equal(JSON.parse(t3LaunchReconciliationToolResult(noThread).content[0]!.text).statusRead, null)
  const oversized = unknownT3Launch({ ...decoded,
    input: { ...decoded.input, threadId: '字'.repeat(50_000) } }, 'reply_unavailable')
  const bounded = t3LaunchReconciliationToolResult(oversized)
  assert.equal(bounded.isError, true)
  assert.equal(JSON.parse(bounded.content[0]!.text).commandId, decoded.commandId)
  assert.equal(bounded.content[0]!.text.includes('字'), false, 'refuse instead of truncating a status target')
})

test('terminal reconciliation reuses the original finite reply serializer and error semantics', () => {
  // Serialization only: this original error fixture is not source/runtime admission.
  const commandId = launchArgs().commandId
  const reply = decodeExecutorT3LaneReply({ ...routing, kind: 'error', method: 'orchestration.launchThread',
    error: { _tag: 'OrchestrationV2ThreadLaunchError', commandId, projectId: 'project:原文',
      message: 'Původní odmítnutí' } })
  assert.ok(reply.kind === 'error' && reply.method === 'orchestration.launchThread')
  const result = t3LaunchReconciliationToolResult({ outcome: 'terminal', commandId,
    correlationId: routing.correlationId, reply })
  assert.deepEqual(result, t3CodingSessionToolResult(reply, commandId))
  assert.equal(result.isError, true)
  assert.equal(JSON.parse(result.content[0]!.text).error._tag, 'OrchestrationV2ThreadLaunchError')
})

test('launch transport identity survives retries but never authorizes changed input', () => {
  const args = launchArgs()
  const decode = (value: unknown) => decodeExecutorT3ToolInput(launchOperation, value)
  const identity = t3ToolLaunchIdentity(decode(args))
  assert.deepEqual(t3ToolLaunchIdentity(decode(structuredClone(args))), identity)
  assert.match(identity.correlationId, /^t3-tool-launch:[0-9a-f]{64}$/u)
  assert.match(identity.readerId, /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u)
  // A changed payload must collide at the same broker row and fail its saved
  // request/authority comparisons, never obtain a fresh transport attempt.
  assert.deepEqual(t3ToolLaunchIdentity(decode({ ...args, input: { ...args.input, title: 'changed' } })), identity)
  for (const changed of [
    { ...args, executorId: 'da42b287-5f71-4fee-851d-65c09be5f546' },
    { ...args, environmentId: 'different-environment' },
    { ...args, commandId: 'next-command', input: { ...args.input, commandId: 'next-command' } },
  ]) {
    const next = t3ToolLaunchIdentity(decode(changed))
    assert.notEqual(next.correlationId, identity.correlationId)
    assert.notEqual(next.readerId, identity.readerId)
  }
  assert.throws(() => t3ToolLaunchIdentity(request()), /T3_COMMAND_ID_REQUIRED/)
})

test('actual launch gateway refuses absent authority without claiming no prior effect or creating retry IDs', async () => {
  const gateway = createT3CodingSessionToolGateway({} as T3CodingSessionToolGatewayServices)
  const actor = { tenant: { teamId: routing.executorId } } as AuthorizedActionContext
  const decoded = decodeExecutorT3ToolInput(launchOperation, launchArgs())
  const responses = []
  for (let attempt = 0; attempt < 2; attempt++) {
    const reply = await gateway.execute(actor, launchOperation, decoded, {})
    assert.equal(reply.isError, true)
    const result = JSON.parse(reply.content[0]!.text)
    assert.equal(result.error, 'CODING_SESSION_EXECUTION_UNAVAILABLE')
    assert.equal(result.outcome, 'unknown')
    assert.equal(result.commandId, decoded.commandId)
    assert.equal(result.correlationId, t3ToolLaunchIdentity(decoded).correlationId)
    assert.equal(result.retry, 'reconcile_same_command')
    assert.equal(reply.content[0]!.text.includes('spusť'), false)
    responses.push(result)
  }
  assert.deepEqual(responses[0], responses[1])
  const ui = createT3FiniteReadGateway({} as T3CodingSessionToolGatewayServices)
  assert.equal(JSON.parse((await ui.execute(actor, launchOperation, decoded, {})).content[0]!.text).error,
    'CODING_SESSION_OPERATION_UNBOUND')
})

test('worker launch origin refuses a changed or revoked Trigger before a synthetic effect', async () => {
  const id = routing.executorId
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: id },
    tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'worker-origin', agentId: id } })
  const original = { parentRunId: id, parentTriggerId: id, parentDeliveryId: id,
    rootTriggerId: id, rootDeliveryId: id, responsibleSubject: id }
  let evidence: typeof original | null = original
  const tx = {
    run: { findUnique: async () => ({ agentId: id, authorityCapturePending: false,
      authorizationOrigin: captureActorAuthorityReference(actor),
      thread: { channel: { id, organizationId: id } } }) },
    channel: { findFirst: async () => ({ projectId: null, teamId: id, systemChannelType: 'client_channel' }) },
    $queryRaw: async (query: { sql: string }) => query.sql.includes('AS "responsibleSubject"')
      ? evidence ? [evidence] : [] : [{ allowed: true }],
  } as unknown as T3CredentialDb
  const saved = await readT3LaunchOrigin(tx, actor, id)
  assert.deepEqual(saved, original)
  const sink: string[] = []
  const effect = async () => {
    await consumeT3LaunchOrigin(tx, actor, saved)
    sink.push('synthetic-effect')
  }
  await effect()
  evidence = { ...original, rootDeliveryId: '276538a4-6d9b-49b5-9bcb-ae047656244a' }
  await assert.rejects(effect, /T3_ENVIRONMENT_AUTHORITY_CHANGED/)
  evidence = null
  await assert.rejects(effect, /T3_ENVIRONMENT_AUTHORITY_CHANGED/)
  assert.deepEqual(sink, ['synthetic-effect'])
  await assert.rejects(() => readT3LaunchOrigin(tx, actor, undefined), /T3_ENVIRONMENT_AUTHORITY_CHANGED/)
})

test('the paired human credential cannot attach a worker parent', async () => {
  const id = routing.executorId
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: id },
    tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'paired-origin', agentCredentialId: id } })
  const tx = {} as T3CredentialDb
  await consumeT3LaunchOrigin(tx, actor, undefined)
  await assert.rejects(() => readT3LaunchOrigin(tx, actor, id), /T3_ENVIRONMENT_AUTHORITY_CHANGED/)
  await assert.rejects(() => readT3LaunchOrigin(tx, { ...actor, actor: { ...actor.actor, actorType: 'agent' } },
    undefined), /T3_ENVIRONMENT_AUTHORITY_CHANGED/)
})

test('paired credential scope is current but cannot create a fresh broker inspection without a Trigger target', async () => {
  const id = routing.executorId
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: id },
    tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'paired-origin', agentCredentialId: id } })
  const input = decodeExecutorT3ToolInput(launchOperation, launchArgs())
  const request = snapshotT3ToolRequest(launchOperation, input, routing)
  const credential = { kind: 'actor' as const, actor }
  let accessScopes = ['coding_sessions_execute']
  const tx = { agentAccessCredential: { findUnique: async () => ({
    organizationId: id, teamId: id, userId: id, tokenVersion: 1, user: { tokenVersion: 1 },
    uoaIdentity: null, expiresAt: new Date(Date.now() + 120_000), revokedAt: null,
    scopes: ['coding_sessions_execute', 'coding_sessions_read'], accessScopes,
  }) } } as unknown as T3CredentialDb
  const method = { method: 'orchestration.launchThread' as const }
  assert.equal((await readT3ActorToolGrantStatus(tx, actor, 'command', method)).current, true)
  accessScopes = ['coding_sessions_read']
  assert.equal((await readT3ActorToolGrantStatus(tx, actor, 'command', method)).current, false)
  accessScopes = ['coding_sessions_execute']
  let touchedBroker = false
  const deps = { authorization: { inspect: async () => ({ initiation: null }) }, get prisma() {
    touchedBroker = true
    throw new Error('unexpected inspection write')
  } } as unknown as T3BrokerDeps
  await assert.rejects(() => prepareT3BrokerExecution(deps, credential, request, AbortSignal.timeout(1000)),
    /T3_LAUNCH_ORIGIN_REQUIRED/)
  assert.equal(touchedBroker, false)
})

test('paired start consumes the approved sponsor and occurrence again before the effect', async () => {
  const id = routing.executorId
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: id },
    tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'paired-effect', agentCredentialId: id } })
  const grant = { id, credentialId: id, agentId: id }
  const scopeKeys = ['coding_sessions_execute', launchOperation.name]
  let liveGrant: typeof grant | null = grant
  let sponsorEnabled = true
  let deliveryCurrent = true
  const tx = {
    $executeRaw: async () => 0,
    $queryRaw: async (query: { sql: string }) => query.sql.includes('launch_delivery_is_current') && deliveryCurrent
      ? [{ id }] : [],
    t3PairedLaunchGrant: { findFirst: async () => liveGrant },
    agent: { findUnique: async () => ({ organizationId: id, deletedAt: null,
      toolPolicy: Object.fromEntries(scopeKeys.map(key => [key, sponsorEnabled])) }),
    findFirst: async () => ({ id }) },
    toolRegistryEntry: { findMany: async () => scopeKeys.map(toolId => ({ toolId })) },
  } as unknown as T3CredentialDb
  const target = { executorId: routing.executorId, environmentId: routing.environmentId }
  const origin = { grantId: id, commandId: 'paired-start', triggerId: id, deliveryId: id, requestDigest: '0'.repeat(64) }
  const effects: string[] = []
  const attempt = async () => {
    await consumeT3PairedLaunchOrigin(tx, actor, target, origin)
    effects.push('synthetic-start')
  }
  await attempt()
  deliveryCurrent = false
  await assert.rejects(attempt)
  deliveryCurrent = true
  sponsorEnabled = false
  await assert.rejects(attempt)
  sponsorEnabled = true
  liveGrant = null
  await assert.rejects(attempt)
  assert.deepEqual(effects, ['synthetic-start'])
})
