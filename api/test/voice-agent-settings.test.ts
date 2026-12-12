import assert from 'node:assert/strict'
import test from 'node:test'
import { NESSIE_CONCEPTS } from '@nessie/runtime'
import type { CanonicalAgentCore } from '@nessie/knowledge'
import { voiceAgentCore } from '../src/services/voice/voice-agent-core.js'

import {
  AGENT_IDENTIFIER_PRESENTATION_INSTRUCTION,
  AGENT_SPEAKING_STYLE_PRESETS,
  buildSpeakingStyleBlock,
  DEFAULT_VOICE_NAME,
  GEMINI_LIVE_VOICES,
  StartVoiceSessionRequestSchema,
} from '@nessie/schemas'

import { resolveVoiceName } from '../src/services/voice/voice-config.js'
import { buildVoiceSystemInstruction } from '../src/services/voice/voice-context.js'
import { voiceToolNames } from '../src/services/voice/voice-tool-catalog.js'

/**
 * The two per-agent settings the Agent Designer writes, at the point where the
 * voice call reads them back.
 */

test('the agent’s own voice wins over the deployment default', () => {
  assert.equal(resolveVoiceName('Kore', { NESSIE_VOICE_GEMINI_VOICE: 'Puck' }), 'Kore')
})

test('a migrated voice agent uses its published identity and rules, however long, and refuses an unreadable core', async () => {
  const agent = { systemManaged: false, systemPrompt: 'Previous identity', speakingStyle: 'Previous rules' }
  const documents = ['identity', 'working_rules'].map(role => ({ role })) as CanonicalAgentCore['documents']
  const core = { documents, estimatedTokens: 2, systemPrompt: 'Current identity', speakingStyle: 'Current rules' }
  assert.deepEqual(await voiceAgentCore(agent, async () => core),
    { agentSystemPrompt: 'Current identity', agentSpeakingStyle: 'Current rules' })
  for (const unavailable of ['denied' as const, { ...core, documents: [] }]) {
    await assert.rejects(voiceAgentCore(agent, async () => unavailable), { code: 'VOICE_AGENT_CORE_UNAVAILABLE' })
  }
  // Long instructions are advice on the agent page, never a reason to refuse a call.
  const long = { ...core, estimatedTokens: 500_000, systemPrompt: 'Dlouhé pokyny. '.repeat(10_000) }
  assert.deepEqual(await voiceAgentCore(agent, async () => long),
    { agentSystemPrompt: long.systemPrompt, agentSpeakingStyle: 'Current rules' })
  assert.deepEqual(await voiceAgentCore(agent, async () => null),
    { agentSystemPrompt: 'Previous identity', agentSpeakingStyle: 'Previous rules' })
})

test('voice receives product concepts and its own direct access, with an explicit typed-work handoff', () => {
  const instruction = buildVoiceSystemInstruction({ agentName: 'Ada', agentSystemPrompt: null,
    toolNames: voiceToolNames() })
  assert.ok(instruction.includes(NESSIE_CONCEPTS))
  assert.match(instruction, /agent=personal assistant.*conversation=private DM/)
  assert.match(instruction, /projects=no; channels=partial; docs=no; files=no/)
  assert.match(instruction, /computers use=no, manage=no; browsers=no; apps use=no, setup=no/)
  assert.match(instruction, /Use pa_send for work in your typed conversation/)
  assert.doesNotMatch(instruction, /That is the complete list/)
  assert.equal(instruction.split(AGENT_IDENTIFIER_PRESENTATION_INSTRUCTION).length - 1, 1)
})

test('a selected agent call requires one agent and conversation pair', () => {
  const installationId = '7a7cc28a-6ed9-40d1-87e4-aa254d6458e6'
  const agentId = '34543fb5-1edb-4c97-b2a2-2c13c4bc4a2f'
  const threadId = 'f9511d3d-81e1-4c22-acd2-a3c90213e35b'
  assert.equal(StartVoiceSessionRequestSchema.safeParse({ installationId }).success, true)
  assert.equal(StartVoiceSessionRequestSchema.safeParse({ installationId, agentId, threadId }).success, true)
  assert.equal(StartVoiceSessionRequestSchema.safeParse({ installationId, agentId }).success, false)
  assert.equal(StartVoiceSessionRequestSchema.safeParse({ installationId, threadId }).success, false)
})

test('a shared agent call describes its actual conversation authority', () => {
  const instruction = buildVoiceSystemInstruction({
    agentName: 'Ada', agentKind: 'shared', agentVisibility: 'team',
    conversationType: 'standard', conversationVisibility: 'private',
    agentSystemPrompt: null, toolNames: voiceToolNames()
  })
  assert.match(instruction, /agent=team \(shared agent\); conversation=private room/)
  assert.doesNotMatch(instruction, /agent=personal assistant/)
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
    toolNames: ['pa_send']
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
    toolNames: ['pa_send']
  })
  assert.doesNotMatch(instruction, /How to talk to this person/u)
})
