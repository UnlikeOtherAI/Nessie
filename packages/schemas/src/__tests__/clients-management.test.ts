import assert from 'node:assert/strict'
import test from 'node:test'
import { ClientsManagementOperationSchema, ClientsOutreachManageInputSchema, ClientsTemplateManageInputSchema,
  clientsOutreachActionWrites } from '../clients-management.js'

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
