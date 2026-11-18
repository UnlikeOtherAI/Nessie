import assert from 'node:assert/strict'
import test from 'node:test'

import { personalAssistantInstructionsFor } from '@nessie/team-admin'

import { buildModelPrompt } from './prompt.js'
import { makeContext, systemContent } from './prompt.fixture.js'

/*
 * The household Personal Assistant (docs/standards/personal-assistant-tools.md
 * → "In a household"): in a family it is introduced as Nessie and its own
 * instructions are followed by the household addendum; in a work team, and for
 * every other agent, the prompt is what it was. `run-context.ts` reads the
 * team's interface only for a Personal Assistant and sets
 * `interfaceInstructions` from `personalAssistantInstructionsFor`.
 */

const assistant = (teamInterface: 'family' | 'work') => {
  const context = makeContext('Personal Assistant')
  context.agent.agentKind = 'personal_assistant'
  context.agent.systemPrompt = 'Do what the person asks.'
  context.interfaceInstructions = personalAssistantInstructionsFor(teamInterface)
  return context
}

test('a family\'s Personal Assistant is Nessie, with the household text after its own instructions', () => {
  const system = systemContent(buildModelPrompt([], assistant('family'), 'Co je dnes k večeři?', null))
  assert.match(system, /^You are Nessie\./)
  const own = system.indexOf('Do what the person asks.')
  const household = system.indexOf(personalAssistantInstructionsFor('family')?.addendum ?? 'missing')
  assert.ok(own >= 0 && household > own, 'the household text follows the assistant\'s own instructions')
})

test('a work team\'s Personal Assistant keeps its name and has no household text', () => {
  const work = systemContent(buildModelPrompt([], assistant('work'), 'wots on my calender', null))
  const unset = makeContext('Personal Assistant')
  unset.agent.agentKind = 'personal_assistant'
  unset.agent.systemPrompt = 'Do what the person asks.'
  assert.equal(work, systemContent(buildModelPrompt([], unset, 'wots on my calender', null)),
    'no interface instructions leave the prompt exactly as before')
  assert.match(work, /^You are Personal Assistant\./)
  assert.equal(work.includes('You are working in a household.'), false)
})
