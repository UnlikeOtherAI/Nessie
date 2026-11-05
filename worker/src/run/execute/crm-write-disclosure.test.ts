import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { parseAgentId, parseChannelId, parseOrganizationId, parseTeamId, type AuthorizedActionContext,
  type CommsContactAgentRequest, type CrmField } from '@nessie/schemas'
import { createConsumedSourceSink } from './disclosure-basis.js'
import { authorizeCrmWriteDisclosure, consumeCrmWriteDisclosure,
  type CrmWriteDisclosureCall } from './crm-write-disclosure.js'
import { runClientsManagementTool } from '../pa-tools/clients-management.js'
import { authorizeToolExecution } from './tool-authorization.js'
import type { RunContext } from './types.js'

const ORG = '11111111-1111-4111-8111-111111111111'
const TEAM = '22222222-2222-4222-8222-222222222222'
const USER = '33333333-3333-4333-8333-333333333333'
const AGENT = '44444444-4444-4444-8444-444444444444'
const RUN = '55555555-5555-4555-8555-555555555555'
const MESSAGE = '66666666-6666-4666-8666-666666666666'
const CHANNEL = '77777777-7777-4777-8777-777777777777'
const OTHER = '88888888-8888-4888-8888-888888888888'
const authorityVersion = '2026-11-05T08:00:00.000Z'
const interval = { state: 'intervals', intervals: [{ start: 480, end: 1020, endDayOffset: 0 }] }
const hours = { timeZone: 'Europe/London', weekly: { mon: interval, tue: interval, wed: interval,
  thu: interval, fri: interval, sat: interval, sun: { state: 'closed', intervals: [] } }, exceptions: [] }

const fixture = () => {
  const sources = createConsumedSourceSink()
  sources.add({ scopeType: 'user', scopeId: USER })
  sources.add({ scopeType: 'channel', scopeId: CHANNEL })
  sources.addPrivateConversationSource({ sourceAuthorUserId: USER, sourceChannelId: CHANNEL })
  sources.openRequestedReads({ userId: USER, messageId: MESSAGE,
    scopeKeys: new Set([`user:${USER}`, `channel:${CHANNEL}`]) })
  const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: USER, roles: ['member'] },
    tenant: { organizationId: parseOrganizationId(ORG), teamId: parseTeamId(TEAM) },
    actionContext: { requestId: 'request', agentId: parseAgentId(AGENT), toolId: 'clients_crm_record_write',
      channelId: parseChannelId(CHANNEL) } }
  const call: CrmWriteDisclosureCall = { actorContext: actor, agentId: AGENT, runId: RUN, threadId: OTHER,
    messageId: MESSAGE, channelId: CHANNEL, organizationId: ORG, teamId: TEAM, toolCallId: 'call-1',
    toolName: 'clients_crm_record_write', sources, args: { action: 'create', object: { kind: 'businesses' },
      record: { authorityVersion, schemaVersion: 'schema-1', values: { name: 'Falkirk photo test', hours } } } }
  const current = {
    request: { role: 'user', userId: USER, agentId: null, onBehalfOfUserId: null, metadata: {} as unknown,
      content: 'Ulož prosím otevírací dobu z mojí fotky pro testovací kavárnu ve Falkirku.',
      deletedAt: null as Date | null },
    run: { id: RUN, agentId: AGENT, threadId: OTHER, triggerMessageId: MESSAGE }, running: true,
    authority: { id: 'authority-1', provider: 'deepcrm', updatedAt: new Date(authorityVersion) },
    prompts: [] as string[], now: 1_000, sourcesAllowed: true,
    schema: { kind: 'businesses', teamId: TEAM, provider: 'deepcrm', objectType: 'company',
      nameField: 'name', authorityVersion, schemaVersion: 'schema-1', authorityId: 'authority-1',
      objectId: 'company-native-id', canConfigure: false, fields: [] as CrmField[] },
    record: { id: 'cafe-1', displayName: 'Native Falkirk café', version: '7', values: {}, redactedKeys: [] },
  }
  const prisma = {
    message: { findFirst: async ({ where }: { where: { id: string; threadId: string } }) =>
      where.id === MESSAGE && where.threadId === OTHER && current.request.deletedAt === null ? current.request : null },
    run: { findFirst: async () => current.running ? current.run : null },
    commsCrmAuthority: { findUnique: async ({ where }: { where: { organizationId_teamId: {
      organizationId: string; teamId: string } } }) => where.organizationId_teamId.organizationId === ORG
        && where.organizationId_teamId.teamId === TEAM ? current.authority : null },
  } as unknown as PrismaClient
  const assertSourcesCurrent = async () => {
    if (!current.sourcesAllowed) throw new Error('An admitted message was revoked or changed.')
  }
  const clientsIdentityOperation = async (request: CommsContactAgentRequest) => {
    assert.equal(request.actorContext.actionContext.toolId, 'clients_crm_read')
    if (request.action.operation !== 'client_management') throw new Error('unexpected operation')
    const read = request.action.management.input
    return read.action === 'get' ? { schema: current.schema, record: current.record } : current.schema
  }
  const mint = (changes: Partial<Parameters<typeof authorizeCrmWriteDisclosure>[0]> = {}) =>
    authorizeCrmWriteDisclosure({ ...call, prisma, liveRequester: true, parentAgentId: null,
      assertSourcesCurrent, clientsIdentityOperation,
      now: () => current.now, runUtility: async prompt => { current.prompts.push(prompt); return '{"write":true}' },
      ...changes })
  return { call, current, sources, mint, prisma, assertSourcesCurrent, clientsIdentityOperation }
}

test('one explicit human task authorizes exact structured CRM values once, with no serializable grant', async () => {
  const f = fixture()
  const admission = await f.mint()
  assert.equal(admission.status, 'authorized')
  if (admission.status !== 'authorized') return
  assert.equal(JSON.stringify(admission.permit), '{}')
  assert.match(f.current.prompts[0]!, /Ulož prosím/)
  assert.match(f.current.prompts[0]!, /Falkirk photo test/)
  assert.match(f.current.prompts[0]!, /Europe\/London/)
  assert.equal(await consumeCrmWriteDisclosure(admission.permit, f.call), true)
  assert.equal(await consumeCrmWriteDisclosure(admission.permit, f.call), false)
  assert.equal(await consumeCrmWriteDisclosure({} as never, f.call), false)
})

test('the real management handler consumes this exact capability before one canonical API dispatch', async () => {
  const f = fixture()
  const admission = await f.mint()
  assert.equal(admission.status, 'authorized')
  if (admission.status !== 'authorized') return
  let calls = 0
  const context = { prisma: f.prisma, agentId: AGENT, actorContext: f.call.actorContext,
    channel: { id: CHANNEL, organizationId: ORG, owningTeamId: TEAM },
    run: { id: RUN, threadId: OTHER, messageId: MESSAGE, interactive: true }, toolCallId: 'call-1',
    consumedSources: f.sources, crmWriteDisclosurePermit: admission.permit,
    clientsIdentityOperation: async () => { calls += 1; return { state: 'done', recordId: 'cafe' } } }
  const result = await runClientsManagementTool(f.call.toolName, context as never, f.call.args)
  assert.equal(JSON.parse(result.outputPreview).recordId, 'cafe')
  await assert.rejects(runClientsManagementTool(f.call.toolName, context as never, f.call.args), /expired or changed/)
  assert.equal(calls, 1)
})

test('a typed Hours field has its own exact permit; a record update pins the existing record revision', async () => {
  const f = fixture()
  f.call.toolName = 'clients_crm_schema_write'
  f.call.actorContext.actionContext.toolId = f.call.toolName
  f.call.args = { action: 'field_define', object: { kind: 'businesses' },
    field: { authorityVersion, schemaVersion: 'schema-1', field: { key: 'opening_hours',
      label: 'Opening hours', type: 'hours' } } }
  const schema = await f.mint()
  assert.equal(schema.status, 'authorized')
  if (schema.status === 'authorized') assert.equal(await consumeCrmWriteDisclosure(schema.permit, f.call), true)
  const update = fixture()
  update.call.args = { ...update.call.args, action: 'update', object: { kind: 'businesses', recordId: 'cafe-1' },
    record: { ...(update.call.args.record as object), version: '7' } }
  const grant = await update.mint()
  assert.equal(grant.status, 'authorized')
  if (grant.status === 'authorized') assert.equal(await consumeCrmWriteDisclosure(grant.permit,
    { ...update.call, args: { ...update.call.args,
      record: { ...(update.call.args.record as object), version: '8' } } }), false)
})

test('preflight grants no permit; dispatch judges exact values after ordinary gates', async () => {
  const f = fixture()
  const context = { agent: { id: AGENT, agentKind: 'personal_assistant', parentAgentId: null },
    task: { id: OTHER }, run: { id: RUN, threadId: OTHER, triggerMessageId: MESSAGE }, channel: { id: CHANNEL,
      organizationId: ORG, owningTeamId: TEAM }, consumedSources: f.sources,
    captureContextSourceReceipts: async () => { await f.assertSourcesCurrent(); return [] } } as unknown as RunContext
  const auth = { agentKind: 'personal_assistant' as const, allowedToolIds: new Set([f.call.toolName]),
    resolvedBuiltinToolIds: new Set([f.call.toolName]), maySuspendForApproval: false, liveRequester: true,
    parentAgentId: null, toolPolicy: null, resumeState: { actorContext: f.call.actorContext,
      interactive: true, messageId: MESSAGE }, runUtility: async (prompt: string) => {
      f.current.prompts.push(prompt); return '{"write":true}'
    } }
  const prisma = { ...f.prisma, policyRule: { findMany: async () => [] } }
  const hooks = { deepWaterHandoffGuard: { suppressBuiltin: async () => false } as never,
    clientsIdentityOperation: f.clientsIdentityOperation, emitAudit: async () => undefined }
  const prepare = await authorizeToolExecution(prisma as never, f.call.actorContext, context,
    f.call.toolName, f.call.args, f.call.toolCallId, { ...auth, consumeApprovalProof: false }, hooks)
  assert.equal(prepare.decision, 'allow')
  assert.ok(prepare.decision === 'allow' && !prepare.crmWriteDisclosurePermit)
  assert.equal(f.current.prompts.length, 0)
  const dispatch = await authorizeToolExecution(prisma as never, f.call.actorContext, context,
    f.call.toolName, f.call.args, f.call.toolCallId, auth, hooks)
  assert.equal(dispatch.decision, 'allow')
  assert.ok(dispatch.decision === 'allow' && dispatch.crmWriteDisclosurePermit)
  assert.equal(f.current.prompts.length, 1)
  f.sources.addPrivateConversationSource({ sourceAuthorUserId: OTHER, sourceChannelId: OTHER })
  const thirdParty = await authorizeToolExecution(prisma as never, f.call.actorContext, context,
    f.call.toolName, f.call.args, f.call.toolCallId, auth, hooks)
  assert.equal(thirdParty.decision, 'deny')
  assert.equal(f.current.prompts.length, 1)
})

for (const author of [OTHER, null]) test(`private author ${author ?? 'unknown'} never gets a judgement`, async () => {
  const f = fixture()
  f.sources.addPrivateConversationSource({ sourceAuthorUserId: author, sourceChannelId: OTHER })
  assert.equal((await f.mint()).status, 'denied')
  assert.equal(f.current.prompts.length, 0)
})

test('other private scopes, delegates, unattended calls and forged human attribution fail closed', async () => {
  for (const scope of [{ scopeType: 'user', scopeId: OTHER }, { scopeType: 'knowledge_space', scopeId: OTHER }]) {
    const f = fixture(); f.sources.add(scope)
    assert.equal((await f.mint()).status, 'denied')
  }
  const f = fixture()
  assert.equal((await f.mint({ liveRequester: false })).status, 'denied')
  assert.equal((await f.mint({ parentAgentId: OTHER })).status, 'denied')
  for (const metadata of [{ delegatedByAgentId: AGENT }, { delegatedFromRunId: RUN }]) {
    f.current.request.metadata = metadata
    assert.equal((await f.mint()).status, 'denied')
  }
  assert.equal((await fixture().mint({ runUtility: undefined })).status, 'denied')
})

test('model denial, malformed output, exceptions and changed sources during judgement deny', async () => {
  for (const response of ['{"write":false}', '```json\n{"write":true}\n```', '{"write":true,"grant":"future"}']) {
    const f = fixture()
    assert.equal((await f.mint({ runUtility: async () => response })).status, 'denied')
  }
  const f = fixture()
  assert.equal((await f.mint({ runUtility: async () => { throw new Error('provider offline') } })).status, 'denied')
  assert.equal((await f.mint({ runUtility: async () => {
    f.sources.add({ scopeType: 'user', scopeId: OTHER }); return '{"write":true}'
  } })).status, 'denied')
})

test('exact target, values, record/schema versions and invocation identity cannot be substituted', async () => {
  const mutations: Array<(call: CrmWriteDisclosureCall) => CrmWriteDisclosureCall> = [
    call => ({ ...call, toolCallId: 'another-call' }), call => ({ ...call, runId: OTHER }),
    call => ({ ...call, teamId: OTHER }), call => ({ ...call, toolName: 'clients_template_manage' }),
    call => ({ ...call, args: { ...call.args, object: { kind: 'businesses', objectId: OTHER } } }),
    call => ({ ...call, args: { ...call.args,
      record: { ...(call.args.record as object), schemaVersion: 'schema-2' } } }),
    call => ({ ...call, args: { ...call.args,
      record: { ...(call.args.record as object), values: { name: 'Another business', hours } } } }),
  ]
  for (const mutate of mutations) {
    const f = fixture(); const admission = await f.mint()
    assert.equal(admission.status, 'authorized')
    if (admission.status === 'authorized') assert.equal(await consumeCrmWriteDisclosure(admission.permit,
      mutate(f.call)), false)
  }
})

test('dispatch rechecks the request, running invocation, authority and admitted source versions', async () => {
  for (const mutate of [
    (f: ReturnType<typeof fixture>) => { f.current.request.deletedAt = new Date() },
    (f: ReturnType<typeof fixture>) => { f.current.request.content += ' changed' },
    (f: ReturnType<typeof fixture>) => { f.current.request.metadata = { delegatedByAgentId: AGENT } },
    (f: ReturnType<typeof fixture>) => { f.current.running = false },
    (f: ReturnType<typeof fixture>) => { f.current.authority.updatedAt = new Date('2026-11-05T09:00:00Z') },
    (f: ReturnType<typeof fixture>) => { f.current.sourcesAllowed = false },
    (f: ReturnType<typeof fixture>) => { f.current.schema.objectId = 'another-native-object' },
    (f: ReturnType<typeof fixture>) => { f.sources.recordAdmittedVersion!({ kind: 'message', id: MESSAGE,
      version: '2', hash: 'changed' }) },
  ]) {
    const f = fixture(); const admission = await f.mint()
    assert.equal(admission.status, 'authorized'); mutate(f)
    if (admission.status === 'authorized')
      assert.equal(await consumeCrmWriteDisclosure(admission.permit, f.call), false)
  }
})

test('a withdrawn request cannot mint a capability before or during the model judgement', async () => {
  const before = fixture(); before.current.request.deletedAt = new Date()
  assert.equal((await before.mint()).status, 'denied')
  assert.equal(before.current.prompts.length, 0)
  const during = fixture()
  assert.equal((await during.mint({ runUtility: async () => {
    during.current.request.deletedAt = new Date(); return '{"write":true}'
  } })).status, 'denied')
})

test('named-record judgement uses a permitted native label/version and dispatch re-reads that anchor', async () => {
  const f = fixture()
  f.call.args = { ...f.call.args, action: 'update', object: { kind: 'businesses', recordId: 'cafe-1' },
    record: { ...(f.call.args.record as object), version: '7' } }
  const grant = await f.mint()
  assert.equal(grant.status, 'authorized')
  assert.match(f.current.prompts[0]!, /Native Falkirk café/)
  assert.match(f.current.prompts[0]!, /company-native-id/)
  f.current.record.displayName = 'Another café'
  if (grant.status === 'authorized') assert.equal(await consumeCrmWriteDisclosure(grant.permit, f.call), false)
  const noRead = fixture()
  assert.equal((await noRead.mint({ clientsIdentityOperation: async () => {
    throw new Error('Read grant revoked')
  } })).status, 'denied')
})

test('a wide company schema does not inflate the exact typed-hours proposal with unrelated definitions', async () => {
  const f = fixture()
  const field: CrmField = { key: 'hours', type: 'hours', label: 'Opening hours', description: '', multiple: false,
    required: false, readOnly: false, custom: true, archivable: true, options: [], hasDefault: false }
  f.current.schema.fields = [field, ...Array.from({ length: 200 }, (_, index) => ({ ...field,
    key: `unrelated_${index}`, type: 'json' as const, config: { schema: { description: 'large'.repeat(20_000) } } }))]
  const admission = await f.mint()
  assert.equal(admission.status, 'authorized')
  assert.ok(Buffer.byteLength(f.current.prompts[0]!) < 5_000, 'ordinary company/hours proposal stays bounded')
  assert.doesNotMatch(f.current.prompts[0]!, /unrelated_0|large/)
  assert.match(f.current.prompts[0]!, /Opening hours/)
})

test('expiry is absolute, one-use and cannot be renewed by rewinding the test clock', async () => {
  const f = fixture(); const admission = await f.mint()
  assert.equal(admission.status, 'authorized')
  if (admission.status !== 'authorized') return
  f.current.now += 30_001
  assert.equal(await consumeCrmWriteDisclosure(admission.permit, f.call), false)
  f.current.now = 1_000
  assert.equal(await consumeCrmWriteDisclosure(admission.permit, f.call), false)
})

test('the structured-value exception excludes data URLs, file descriptors and arbitrary JSON documents', async () => {
  for (const value of ['data:image/jpeg;base64,secret',
    { mimeType: 'image/jpeg', data: 'secret' }, { data: 'document' }]) {
    const f = fixture()
    const record = f.call.args.record as Record<string, unknown>
    f.call.args = { ...f.call.args, record: { ...record, values: { evidence: value } } }
    assert.equal((await f.mint()).status, 'denied')
    assert.equal(f.current.prompts.length, 0)
  }
})
