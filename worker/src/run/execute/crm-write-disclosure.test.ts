import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { parseAgentId, parseChannelId, parseOrganizationId, parseTeamId, redactDetectedSecrets,
  type AuthorizedActionContext,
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
    agent: { findUnique: async () => ({ agentKind: 'personal_assistant' }) },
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

test('a real schema fingerprint survives the read/redaction/write boundary without weakening the exact permit', async () => {
  const f = fixture()
  const revision = '6c1234f93521b86e87405d79a0536c182edf40b213673d5829aec1f570c98a62'
  f.current.schema.schemaVersion = revision
  const context = { prisma: f.prisma, agentId: AGENT, actorContext: f.call.actorContext,
    channel: { id: CHANNEL, organizationId: ORG, owningTeamId: TEAM },
    run: { id: RUN, threadId: OTHER, messageId: MESSAGE, interactive: true }, toolCallId: 'call-1',
    consumedSources: f.sources, clientsIdentityOperation: f.clientsIdentityOperation }
  const read = await runClientsManagementTool('clients_crm_read', { ...context,
    actorContext: { ...context.actorContext, actionContext: { ...context.actorContext.actionContext,
      toolId: 'clients_crm_read' } } } as never,
    { action: 'schema', object: { kind: 'businesses' } })
  const schema = JSON.parse(redactDetectedSecrets(read.outputPreview))
  assert.notEqual(redactDetectedSecrets(revision), revision)
  assert.equal(redactDetectedSecrets(schema.schemaVersion), schema.schemaVersion,
    'the identifier also survives argument values being filtered on their own')
  f.call.args.record = { ...(f.call.args.record as object), schemaVersion: schema.schemaVersion }
  const grant = await f.mint()
  assert.equal(grant.status, 'authorized')
  if (grant.status !== 'authorized') return
  let dispatches = 0
  await runClientsManagementTool(f.call.toolName, { ...context, crmWriteDisclosurePermit: grant.permit,
    clientsIdentityOperation: async (request: CommsContactAgentRequest) => {
      dispatches += 1
      assert.equal(request.action.operation, 'client_management')
      if (request.action.operation === 'client_management'
        && request.action.management.tool === 'clients_crm_record_write')
        assert.equal(request.action.management.input.record.schemaVersion, revision)
      return { state: 'done', recordId: 'cafe' }
    } } as never, f.call.args)
  assert.equal(dispatches, 1)
  f.current.schema.schemaVersion = `${revision.slice(0, -1)}3`
  assert.equal((await f.mint()).status, 'denied', 'old public references do not bypass canonical freshness')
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
  const prisma = {
    ...f.prisma,
    policyRule: { findMany: async () => [] },
    teamSectionRule: { findMany: async ({ where }: { where: unknown }) => {
      assert.deepEqual(where, { teamId: TEAM, subject: { in: ['', USER] } })
      return []
    } },
  }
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

const familyCall = (tool: string, args: Record<string, unknown>) => {
  const f = fixture()
  f.call.toolName = tool
  f.call.actorContext.actionContext.toolId = tool
  f.call.args = args
  return f
}
const noCrm = (prisma: PrismaClient) => ({ ...prisma,
  commsCrmAuthority: { findUnique: async () => { throw new Error('This family needs no CRM binding') } },
}) as unknown as PrismaClient

test('nested Clients writes in a Personal Assistant conversation require the author’s exact request', async () => {
  const f = familyCall('clients_workspace_change', { action: 'tool_write', name: 'nessie_clients_crm_record_update',
    arguments: { name: 'Friday desk' } })
  f.current.request.content = 'Rename the Clients record to Friday desk.'
  const admission = await f.mint()
  assert.equal(admission.status, 'authorized')
  if (admission.status !== 'authorized') return
  assert.equal(await consumeCrmWriteDisclosure(admission.permit, { ...f.call,
    args: { ...f.call.args, arguments: { name: 'Different name' } } }), false)
  f.sources.addPrivateConversationSource({ sourceAuthorUserId: OTHER, sourceChannelId: OTHER })
  assert.equal((await f.mint()).status, 'denied')
  assert.equal(f.current.prompts.length, 1, 'another author is refused before the model judges the request')
})

test('private PA templates retain the full canonical HTML contract without a CRM binding or photo size cap', async () => {
  const body = `<p>${'Welcome. '.repeat(2_000)}</p>`
  const f = familyCall('clients_template_manage', { action: 'template_create', template: {
    name: 'Friday welcome', purpose: 'service', defaultLanguage: 'en',
    variants: [{ channel: 'email', language: 'en', subject: 'Welcome', body }],
  } })
  f.current.request.content = 'plz save this whole HTML as our Friday welcome template, cheers'
  let reads = 0
  const admission = await f.mint({ prisma: noCrm(f.prisma),
    clientsIdentityOperation: async () => { reads += 1; throw new Error('A new template has no existing target') } })
  assert.equal(admission.status, 'authorized')
  assert.ok(Buffer.byteLength(f.current.prompts[0]!) > 16_384)
  assert.ok(f.current.prompts[0]!.includes(body))
  assert.equal(reads, 0)
  if (admission.status === 'authorized') {
    assert.equal(await consumeCrmWriteDisclosure(admission.permit, f.call), true)
    assert.equal(await consumeCrmWriteDisclosure(admission.permit, f.call), false)
  }
})

test('family changes bind canonical target wording and reject changed values, revocation and foreign sources', async () => {
  const make = () => familyCall('clients_template_manage', { action: 'variant_save', templateId: OTHER,
    variant: { channel: 'sms', language: 'cs', body: 'Čau, v pátek otvíráme dřív.' } })
  for (const change of ['target', 'values', 'source', 'foreign', 'deleted'] as const) {
    const f = make()
    const current = { template: { id: OTHER, name: 'Native Friday notice', purpose: 'service',
      mergeFields: [], defaultLanguage: 'cs', archivedAt: null, createdAt: authorityVersion,
      updatedAt: authorityVersion, variants: [] } }
    const admission = await f.mint({ prisma: noCrm(f.prisma), clientsIdentityOperation: async request => {
      assert.equal(request.actorContext.actionContext.toolId, 'clients_template_manage'); return current
    } })
    assert.equal(admission.status, 'authorized')
    assert.match(f.current.prompts[0]!, /Native Friday notice/)
    if (change === 'target') current.template.name = 'A different template'
    if (change === 'values') f.call.args.variant = { channel: 'sms', language: 'cs', body: 'Different words' }
    if (change === 'source') f.current.sourcesAllowed = false
    if (change === 'foreign') f.sources.addPrivateConversationSource({ sourceAuthorUserId: OTHER, sourceChannelId: OTHER })
    if (change === 'deleted') f.current.request.deletedAt = new Date()
    if (admission.status === 'authorized') assert.equal(await consumeCrmWriteDisclosure(admission.permit, f.call), false)
  }
})

test('outreach settings use their own selected-team contract and a canonical read is still required', async () => {
  const f = familyCall('clients_outreach_manage', { action: 'settings_update', patch: { maxRecipientsPerBatch: 50 } })
  const settings = { maxRecipientsPerBatch: 500, smsOptOutLine: {} }
  const admission = await f.mint({ prisma: noCrm(f.prisma), clientsIdentityOperation: async request => {
    assert.equal(request.action.operation === 'client_management' && request.action.management.input.action,
      'settings_get'); return settings
  } })
  assert.equal(admission.status, 'authorized')
  settings.maxRecipientsPerBatch = 100
  if (admission.status === 'authorized') assert.equal(await consumeCrmWriteDisclosure(admission.permit, f.call), false)
  const denied = familyCall('clients_outreach_manage', f.call.args)
  assert.equal((await denied.mint({ prisma: noCrm(denied.prisma), clientsIdentityOperation: async () => {
    throw new Error('Read grant revoked')
  } })).status, 'denied')
})

test('batch cancellation binds the named batch revision without volatile delivery telemetry', async () => {
  const f = familyCall('clients_outreach_manage', { action: 'batch_cancel', batchId: OTHER })
  const count = { recipients: 2, pending: 2, sent: 0, failed: 0, unknown: 0, skipped: 0, replied: 0 }
  const batch = { id: OTHER, name: 'Friday notice', channel: 'email', purpose: 'service', status: 'sending',
    endpoint: { id: MESSAGE, label: 'Support', address: 'support@example.test' }, templateId: null,
    sourceLanguage: 'en', translate: false, revision: 7, scheduledFor: null, counts: count, paused: null,
    cancelRequested: false, proposedByAgentId: null, createdAt: authorityVersion, updatedAt: authorityVersion,
    sentAt: null, completedAt: null, subject: 'Friday', body: 'We open early', fields: {},
    audience: { kind: 'addresses', items: [{ to: 'customer@example.test' }] },
    audienceProgress: { looked: 0, recipients: 0, skipped: {}, state: 'none', total: 0 },
    renderings: [], estimate: null, approvalId: null }
  // The canonical presenter supplies default skipped counters even on an unfinished audience.
  const admission = await f.mint({ prisma: noCrm(f.prisma), clientsIdentityOperation: async () => batch })
  assert.equal(admission.status, 'authorized')
  batch.counts.sent += 1
  batch.counts.pending -= 1
  batch.updatedAt = '2026-11-05T09:00:00.000Z'
  if (admission.status === 'authorized') assert.equal(await consumeCrmWriteDisclosure(admission.permit, f.call), true)
})

test('profile proposals bind current authority and reviewed schema; native self-confirm remains impossible', async () => {
  const f = familyCall('clients_crm_profile_write', { action: 'install', installation: {
    authorityVersion, schemaVersion: 'schema-1', proposalHash: 'proposal-1', confirmed: true } })
  const catalog = { teamId: TEAM, provider: 'deepcrm', authorityId: 'authority-1', authorityVersion,
    schemaVersion: 'schema-1', canConfigure: true, objects: [], relations: [], mapping: null,
    capabilities: { records: { state: 'ready' }, objectDefinition: { state: 'ready' },
      associationMetadata: { state: 'ready' }, associationWrite: { state: 'ready' } } }
  const proposal = { authorityId: 'authority-1', authorityVersion, schemaVersion: 'schema-1',
    proposalHash: 'proposal-1', steps: [{ key: 'object:person', label: 'People', state: 'create',
      compatibilityHash: 'h1' }], supported: true }
  const execute = async (request: CommsContactAgentRequest) => {
    assert.equal(request.actorContext.actionContext.toolId, 'clients_crm_profile_read')
    return request.action.operation === 'client_management' && request.action.management.input.action === 'catalog'
      ? catalog : proposal
  }
  const admission = await f.mint({ clientsIdentityOperation: execute })
  assert.equal(admission.status, 'authorized')
  proposal.steps[0]!.label = 'Another model'
  if (admission.status === 'authorized') assert.equal(await consumeCrmWriteDisclosure(admission.permit, f.call), false)
  f.call.args = { action: 'advance', advance: { setupId: OTHER, confirmed: true, acceptContinuation: true } }
  assert.equal((await f.mint({ clientsIdentityOperation: execute })).status, 'denied')
})
