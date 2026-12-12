import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { getEditState } from '../src/components/features/triggers/trigger-config'
import { canRunTriggerNow } from '../src/components/features/triggers/trigger-presentation'
import { buildWebhookSubmitPayload } from '../src/components/features/triggers/webhook-trigger-form'
import type { AgentTriggerRecord } from '../src/lib/api-client'

const settings = { organizationSlug: 'unlikeotherai', mode: 'new_issues' as const, projectId: randomUUID(),
  boardId: randomUUID(), bugTypeId: randomUUID(), routes: [{ projectSlug: 'nessie-server', epicId: randomUUID() }] }
const trigger = { id: randomUUID(), agentId: randomUUID(), enabled: true, status: 'active', type: 'webhook',
  name: 'Sentry', config: { sentry: settings } } as AgentTriggerRecord

test('Sentry defaults survive editing, require a create secret and keep the secret out of draft state', () => {
  const form = getEditState(trigger, [])
  assert.deepEqual(form.webhook?.settings, settings)
  assert.ok('error' in buildWebhookSubmitPayload(form, 'create'))
  const secret = 'fixture-client-secret'
  const created = buildWebhookSubmitPayload(form, 'create', undefined, secret)
  assert.ok('payload' in created)
  assert.equal(created.payload.webhookSigningSecret, secret)
  assert.doesNotMatch(JSON.stringify(form), /fixture-client-secret|webhookSigningSecret/)
  const edited = buildWebhookSubmitPayload(form, 'edit', trigger)
  assert.ok('payload' in edited)
  assert.equal(edited.payload.webhookSigningSecret, undefined, 'an edit preserves the saved server secret')
  assert.equal(canRunTriggerNow(trigger), false)
  assert.equal(canRunTriggerNow({ ...trigger, config: {} }), true)
  assert.ok('error' in buildWebhookSubmitPayload({ ...form, targetKind: 'workflow' }, 'create', undefined, secret))
})
