import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { CommsAgentModeSchema, CommsEndpointProviderSchema } from '@nessie/schemas'
import {
  commsAgentModeOptions, presentedCommsAgentMode,
} from '../src/components/features/comms/agent-mode-policy.js'

test('email offers reading, explicit assistance or drafting, including legacy automatic rows', () => {
  assert.deepEqual(commsAgentModeOptions('email'), ['read', 'on_request', 'draft'])
  const legacy = { mode: 'auto' as const, authorized: false }
  assert.equal(presentedCommsAgentMode('email', legacy.mode), 'draft')
  assert.deepEqual(legacy, { mode: 'auto', authorized: false }, 'presenting a legacy role must not amend it')
  assert.equal(presentedCommsAgentMode('email', 'on_request'), 'on_request')
  assert.equal(presentedCommsAgentMode('email', 'draft'), 'draft')
})

test('Apple Messages for Business offers only reading and explicit assistance', () => {
  assert.deepEqual(commsAgentModeOptions('apple_business'), ['read', 'on_request'])
})

test('Meta, SMS and other non-email providers retain all their mode choices and values', () => {
  const others = CommsEndpointProviderSchema.options.filter((value) => value !== 'email' && value !== 'apple_business')
  for (const provider of others) {
    assert.deepEqual(commsAgentModeOptions(provider), ['read', 'on_request', 'draft', 'auto'], provider)
    for (const mode of CommsAgentModeSchema.options) {
      assert.equal(presentedCommsAgentMode(provider, mode), mode, `${provider}: ${mode}`)
    }
  }
})

test('email setup and status copy is complete in all seven viewer languages', () => {
  const statuses = ['emailOnRequest', 'emailOnDraft', 'emailWorking', 'emailAwaitingApproval',
    'emailPausedByPerson', 'emailPausedLimit', 'emailLimitDetail', 'emailPausedAuthority',
    'emailResume', 'emailNoResponder']
  for (const locale of ['en-GB', 'en-US', 'cs', 'de', 'es', 'fr', 'it']) {
    const words = JSON.parse(readFileSync(new URL(`../src/i18n/locales/${locale}/comms.json`, import.meta.url), 'utf8'))
    assert.deepEqual(Object.keys(words.agents.emailModes).sort(), ['draft', 'on_request', 'read'], locale)
    assert.deepEqual(Object.keys(words.agents.emailModeHelp).sort(), ['draft', 'on_request', 'read'], locale)
    for (const value of [words.agents.emailIntro, ...Object.values(words.agents.emailModes),
      ...Object.values(words.agents.emailModeHelp), ...statuses.map((key) => words.agentLine[key])]) {
      assert.ok(typeof value === 'string' && value.trim().length > 0, `${locale}: email policy copy missing`)
    }
  }
})
