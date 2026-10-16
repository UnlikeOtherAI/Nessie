import assert from 'node:assert/strict'
import test from 'node:test'
import { NESSIE_CONCEPTS } from '@nessie/runtime'

import {
  AGENT_IDENTIFIER_PRESENTATION_INSTRUCTION,
  AGENT_SPEAKING_STYLE_PRESETS,
  buildSpeakingStyleBlock,
  DEFAULT_VOICE_NAME,
  GEMINI_LIVE_VOICES,
} from '@nessie/schemas'

import { buildVoiceSystemInstruction } from '../src/services/voice/voice-context.js'
import { resolveVoiceName } from '../src/services/voice/voice-configuration.js'
import { voiceToolNames } from '../src/services/voice/voice-tools.js'

/**
 * The two per-agent settings the Agent Designer writes, at the point where the
 * voice call reads them back.
 */

test('the agent’s own voice wins over the deployment default', () => {
  assert.equal(resolveVoiceName('Kore', { NESSIE_VOICE_GEMINI_VOICE: 'Puck' }), 'Kore')
})

test('voice receives product concepts and its own direct access, with an explicit typed-work handoff', () => {
  const instruction = buildVoiceSystemInstruction({ agentName: 'Ada', agentSystemPrompt: null,
    toolNames: voiceToolNames(), userDisplayName: null })
  assert.ok(instruction.includes(NESSIE_CONCEPTS))
  assert.match(instruction, /agent=personal assistant.*conversation=private DM/)
  assert.match(instruction, /projects=no; channels=partial; docs=no; files=no/)
  assert.match(instruction, /computers use=no, manage=no; browsers=no; apps use=no, setup=no/)
  assert.match(instruction, /Use pa_send for work in your typed conversation/)
  assert.doesNotMatch(instruction, /That is the complete list/)
  assert.equal(instruction.split(AGENT_IDENTIFIER_PRESENTATION_INSTRUCTION).length - 1, 1)
})

test('an agent with no voice falls back to the deployment default', () => {
  assert.equal(resolveVoiceName(null, { NESSIE_VOICE_GEMINI_VOICE: 'Puck' }), 'Puck')
  assert.equal(resolveVoiceName(undefined, {}), DEFAULT_VOICE_NAME)
})

test('a name outside the curated list never reaches Gemini’s setup', () => {
  // Gemini closes the socket on an unknown `voiceName`, so an operator typo in
  // the deployment default would otherwise fail every call rather than one.
  assert.equal(resolveVoiceName('Nonesuch', { NESSIE_VOICE_GEMINI_VOICE: 'Kore' }), 'Kore')
  assert.equal(resolveVoiceName(null, { NESSIE_VOICE_GEMINI_VOICE: 'Typo' }), DEFAULT_VOICE_NAME)
  assert.ok(GEMINI_LIVE_VOICES.some((voice) => voice.name === DEFAULT_VOICE_NAME))
})

test('the speaking style reaches the call’s system instruction', () => {
  const style = AGENT_SPEAKING_STYLE_PRESETS[1].text
  const instruction = buildVoiceSystemInstruction({
    agentName: 'Ada',
    agentSpeakingStyle: style,
    agentSystemPrompt: null,
    toolNames: ['pa_send'],
    userDisplayName: 'Ondrej',
  })

  // Rendered by the one shared builder, so the spoken surface and the typed
  // system prompt cannot describe the same choice differently.
  assert.ok(instruction.includes(buildSpeakingStyleBlock(style) ?? ''))
})

test('a blank speaking style adds nothing at all', () => {
  assert.equal(buildSpeakingStyleBlock('   '), null)
  const instruction = buildVoiceSystemInstruction({
    agentName: 'Ada',
    agentSpeakingStyle: '   ',
    agentSystemPrompt: null,
    toolNames: ['pa_send'],
    userDisplayName: null,
  })
  assert.doesNotMatch(instruction, /How to talk to this person/u)
})
