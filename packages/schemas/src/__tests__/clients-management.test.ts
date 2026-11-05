import assert from 'node:assert/strict'
import test from 'node:test'
import { ClientsManagementOperationSchema, ClientsOutreachManageInputSchema, ClientsTemplateManageInputSchema,
  clientsOutreachActionWrites } from '../clients-management.js'
import { decodeCrmRevisionFields, presentCrmProfileProposal } from '../clients-profile-model.js'
import { redactDetectedSecrets } from '../secret-scan.js'

test('management inputs are bounded product actions and cannot contain caller authority or a send', () => {
  assert.equal(ClientsOutreachManageInputSchema.safeParse({ action: 'batch_send', batchId: 'x' }).success, false)
  assert.equal(ClientsOutreachManageInputSchema.safeParse({ action: 'batch_resume', batchId: 'x' }).success, false)
  assert.equal(ClientsTemplateManageInputSchema.safeParse({ action: 'template_list', teamId: 'another' }).success,
    false)
  assert.equal(ClientsManagementOperationSchema.safeParse({ operation: 'client_management',
    management: { tool: 'crm_record_erase', input: {} } }).success, false)
  assert.equal(clientsOutreachActionWrites('template_list'), false)
  assert.equal(clientsOutreachActionWrites('batch_review'), true)
  assert.equal(clientsOutreachActionWrites('whatsapp_submit'), true)
  assert.equal(ClientsManagementOperationSchema.safeParse({ operation: 'client_management',
    management: { tool: 'clients_crm_record_write', input: { action: 'create', object: { kind: 'businesses' },
      record: { authorityVersion: 'v1', schemaVersion: 's1', values: { name: 'Cafe' },
        idempotencyKey: '11111111-1111-4111-8111-111111111111' } } } }).success, false,
  'internal create identity cannot be supplied by a model')
})

test('template schemas retain multilingual wording without interpreting its meaning', () => {
  const input = { action: 'template_create', template: { name: 'Ahoj, máš chvíli?', purpose: 'service',
    defaultLanguage: 'cs', variants: [{ channel: 'sms', language: 'cs', body: 'Čau kámo, v pátak votevřeno.' }] } }
  assert.deepEqual(ClientsTemplateManageInputSchema.parse(input), input)
})

test('public CRM revisions round-trip through secret filtering while user content remains filtered', () => {
  const hash = '6c1234f93521b86e87405d79a0536c182edf40b213673d5829aec1f570c98a62'
  const proposal = presentCrmProfileProposal({ authorityId: 'authority', authorityVersion: 'v1',
    schemaVersion: hash, proposalHash: hash, supported: true,
    steps: [{ key: 'hours', label: `private ${hash}`, state: 'create', compatibilityHash: hash }] })
  const filtered = JSON.parse(redactDetectedSecrets(JSON.stringify(proposal)))
  assert.equal(filtered.schemaVersion, proposal.schemaVersion)
  assert.equal(filtered.steps[0].compatibilityHash, proposal.steps[0]!.compatibilityHash)
  assert.notEqual(filtered.steps[0].label, proposal.steps[0]!.label)
  const input = { schemaVersion: proposal.schemaVersion, proposalHash: proposal.proposalHash,
    version: null, values: { schemaVersion: hash }, config: { proposalHash: hash }, continuation: hash }
  const decoded = decodeCrmRevisionFields(input)
  assert.equal(decoded.schemaVersion, hash)
  assert.equal(decoded.proposalHash, hash)
  assert.deepEqual(decoded.values, input.values)
  assert.equal(decoded.config, input.config)
  assert.equal(decoded.continuation, hash)
  assert.equal(decoded.version, null)
  const protectedInput = JSON.parse(redactDetectedSecrets(JSON.stringify(decoded)))
  assert.notEqual(protectedInput.values.schemaVersion, hash)
  assert.notEqual(protectedInput.config.proposalHash, hash)
  for (const value of ['7', '2026-11-05T08:00:00.000Z', 'nessie_crm_revision_incomplete'])
    assert.equal(decodeCrmRevisionFields({ schemaVersion: value }).schemaVersion, value)
  assert.deepEqual(decodeCrmRevisionFields({ values: { revision: hash }, version: undefined }),
    { values: { revision: hash }, version: undefined })
})
