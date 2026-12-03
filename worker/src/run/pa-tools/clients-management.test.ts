import assert from 'node:assert/strict'
import test from 'node:test'
import { zodToJsonSchema } from 'zod-to-json-schema'
import { BUILTIN_TOOL_DEFINITIONS, STRUCTURALLY_APPROVAL_GATED_TOOL_IDS } from '@nessie/runtime'
import { parseOrganizationId, parseTeamId, type CommsContactAgentRequest } from '@nessie/schemas'
import { builtinCatalogOperations } from '../tool-catalog-adapter.js'
import { createConsumedSourceSink } from '../execute/disclosure-basis.js'
import { clientsReplyRunHolds } from '../execute/clients-reply-setup.js'
import { runClientsManagementTool } from './clients-management.js'

const ORG = '11111111-1111-4111-8111-111111111111'
const TEAM = '22222222-2222-4222-8222-222222222222'
const USER = '33333333-3333-4333-8333-333333333333'
const AGENT = '44444444-4444-4444-8444-444444444444'
const RUN = '55555555-5555-4555-8555-555555555555'
const RECORD = '66666666-6666-4666-8666-666666666666'
const fixture = () => {
  const calls: CommsContactAgentRequest[] = []
  const context = { agentId: AGENT, actorContext: {
    actor: { actorType: 'user', actorId: USER },
    tenant: { organizationId: parseOrganizationId(ORG), teamId: parseTeamId(TEAM) },
    actionContext: { requestId: 'request', agentId: AGENT, toolId: 'clients_template_manage', purpose: '' },
  }, channel: { organizationId: parseOrganizationId(ORG), owningTeamId: TEAM },
  run: { id: RUN, interactive: true }, consumedSources: createConsumedSourceSink(),
  clientsIdentityOperation: async (request: CommsContactAgentRequest) => {
    calls.push(request); return { outcome: 'saved', reference: RECORD }
  } }
  return { calls, context }
}

test('management discovery carries nested canonical schemas and customer wakes cannot hold it', () => {
  const definitions = BUILTIN_TOOL_DEFINITIONS.filter(tool =>
    tool.category === 'clients' && tool.deriveParametersFromInputSchema)
  assert.ok(definitions.length >= 8, 'the Clients management family is registered')
  for (const definition of definitions) {
    const id = definition.id
    assert.equal(clientsReplyRunHolds(id), false)
    // The reads a scheduled run may make as the person it carries; every other one needs a live person and a grant.
    if (id === 'clients_crm_read' || id === 'clients_outreach_read') {
      assert.equal(definition.safe, true, `${id} reads`)
      assert.ok(!definition.requiresLiveRequester, `${id} needs no live person`)
    } else assert.ok(definition?.requiresLiveRequester && definition.requiresExplicitGrant)
    const operation = builtinCatalogOperations([definition])[0]!
    const { inputSchema } = operation.descriptor
    for (const keyword of ['anyOf', 'oneOf', 'allOf']) {
      assert.ok(!(keyword in inputSchema), `${id} must load on Claude`)
    }
    const canonical = zodToJsonSchema(definition.inputSchema!, { $refStrategy: 'none' })
    assert.ok('anyOf' in canonical)
    assert.deepEqual(inputSchema.required, ['action'])
    assert.deepEqual(inputSchema.dependencies, { action: { anyOf: canonical.anyOf } })
    if (id === 'clients_crm_read') {
      assert.deepEqual(inputSchema.properties, {
        action: { type: 'string' }, object: { type: 'object' }, query: { type: 'object' },
        present: { type: 'boolean' }, record: { type: 'object' },
      })
    }
    const schema = JSON.stringify(operation.descriptor.inputSchema)
    assert.ok(Buffer.byteLength(JSON.stringify(operation.descriptor)) < 22_000, `${id} must fit activation budget`)
    if (id === 'clients_template_manage') {
      assert.match(schema, /template_create/)
      assert.match(schema, /whatsapp_submit/)
      assert.match(schema, /defaultLanguage/)
      assert.doesNotMatch(schema, /batch_send|batch_resume/)
    } else if (id === 'clients_outreach_manage') {
      assert.match(schema, /expectedRevision/)
      assert.match(schema, /channels_list/)
      assert.match(schema, /contact_lists/)
    }
    else assert.match(schema, /action/)
    if (id === 'clients_crm_profile_write' || id === 'clients_crm_schema_write' || id === 'clients_workspace_change') {
      assert.equal(definition.requiresApproval, true)
      assert.ok(STRUCTURALLY_APPROVAL_GATED_TOOL_IDS.has(id), id)
    }
  }
})

test('template content is carried verbatim and a model cannot substitute actor/team or send actions', async () => {
  const { calls, context } = fixture()
  const input = { action: 'template_create', template: { name: 'Páteční časy — Falkirk', purpose: 'service',
    defaultLanguage: 'cs', mergeFields: [],
    variants: [{ channel: 'sms', language: 'cs', body: 'Čau {{first_name}}, otvíráme.' }] } }
  await runClientsManagementTool('clients_template_manage', context as never, input)
  assert.equal(calls.length, 1)
  assert.equal(calls[0]!.actorContext.actor.actorId, USER)
  assert.equal(calls[0]!.actorContext.tenant.teamId, TEAM)
  assert.deepEqual(calls[0]!.action, { operation: 'client_management', management: {
    tool: 'clients_template_manage', input } })
  await assert.rejects(runClientsManagementTool('clients_template_manage', context as never,
    { ...input, teamId: RECORD }))
  await assert.rejects(runClientsManagementTool('clients_outreach_manage', context as never,
    { action: 'batch_send', batchId: RECORD }))
  assert.equal(calls.length, 1)
})

test('unattended/customer runs and restricted-source team writes stop before the API', async () => {
  const { calls, context } = fixture()
  context.run.interactive = false
  await assert.rejects(runClientsManagementTool('clients_outreach_manage', context as never,
    { action: 'template_list' }), /live person/)
  context.run.interactive = true
  context.actorContext.actionContext.purpose = 'clients.reply'
  await assert.rejects(runClientsManagementTool('clients_crm_watch', context as never,
    { action: 'read', recordId: RECORD }), /live person/)
  context.actorContext.actionContext.purpose = ''
  context.consumedSources.add({ scopeType: 'user', scopeId: USER })
  await assert.rejects(runClientsManagementTool('clients_outreach_manage', context as never,
    { action: 'settings_update', patch: { maxRecipientsPerBatch: 50 } }), /Restricted source content/)
  assert.equal(calls.length, 0)
  await runClientsManagementTool('clients_crm_watch', context as never, { action: 'read', recordId: RECORD })
  assert.equal(calls.length, 1, 'the person’s own watch stays private')
})

test('nested Clients writes cannot dispatch private conversation with ordinary approval alone', async () => {
  const { calls, context } = fixture()
  const input = { action: 'tool_write', name: 'nessie_clients_crm_record_update' }
  context.consumedSources.addPrivateConversationSource({ sourceAuthorUserId: USER, sourceChannelId: RECORD })
  await assert.rejects(runClientsManagementTool('clients_workspace_change', context as never, input), /original author/)
  assert.equal(calls.length, 0)
  await runClientsManagementTool('clients_workspace_change', { ...context,
    consumedSources: createConsumedSourceSink() } as never, input)
  assert.equal(calls.length, 1)
})

test('a scheduled run reads records as the person it carries; nobody, a customer wake or a refused person cannot',
  async () => {
    const { calls, context } = fixture()
    const read = { action: 'catalog' }
    // A schedule's run: the agent acts, carrying the schedule's creator.
    Object.assign(context.actorContext, { actor: { actorType: 'agent', actorId: AGENT } })
    Object.assign(context.actorContext.actionContext, { effectiveUserId: USER, toolId: 'clients_crm_read' })
    context.run.interactive = false
    // The stand-in API answer is not a catalogue; what matters is that the read reached the API as that person.
    await runClientsManagementTool('clients_crm_read', context as never, read).catch(() => undefined)
    assert.equal(calls.length, 1, 'the read reaches the API, which verifies the person again')
    assert.equal(calls[0]!.actorContext.actionContext.effectiveUserId, USER)
    assert.ok(context.consumedSources.list().some((source) => source.scopeType === 'user' && source.scopeId === USER),
      'a record read keeps restricting the reply to its person')
    await assert.rejects(runClientsManagementTool('clients_outreach_manage', context as never,
      { action: 'batch_list' }), /live person/, 'management that can write still needs a live person')
    assert.equal(calls.length, 1)

    const nobody = fixture()
    Object.assign(nobody.context.actorContext, { actor: { actorType: 'agent', actorId: AGENT } })
    nobody.context.run.interactive = false
    await assert.rejects(runClientsManagementTool('clients_crm_read', nobody.context as never, read), /acts for nobody/)

    const customer = fixture()
    customer.context.actorContext.actionContext.purpose = 'clients.reply'
    await assert.rejects(runClientsManagementTool('clients_crm_read', customer.context as never, read),
      /woken by a customer/)
    assert.equal(nobody.calls.length + customer.calls.length, 0, 'neither reaches the API')

    const refused = fixture()
    refused.context.clientsIdentityOperation = async () => { throw new Error('CLIENTS_CARRIED_PERSON_REFUSED') }
    await assert.rejects(runClientsManagementTool('clients_crm_read', refused.context as never, read),
      (error: unknown) => error instanceof Error && /sign in again/.test(error.message)
        && (error as { requesterIdentityRefused?: boolean }).requesterIdentityRefused === true,
      'a refused person fails the run as theirs to repair')
  })
