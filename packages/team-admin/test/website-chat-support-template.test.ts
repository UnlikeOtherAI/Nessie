import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test, { type TestContext } from 'node:test'

import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { AgentAvatarBackgroundColorSchema } from '@nessie/schemas'

import {
  SUPPORT_AGENT_TILE_COLOR,
  SUPPORT_PROMPT,
  supportAgentToolPolicy,
  supportAgentTools,
} from '../src/website-chat-support-template.js'

/** Turns the Clients writers on for one test (`NESSIE_CLIENTS_WRITERS`); each test file is its own process. */
const enableClientsWriters = (t: TestContext) => {
  const previous = process.env.NESSIE_CLIENTS_WRITERS
  process.env.NESSIE_CLIENTS_WRITERS = 'on'
  t.after(() => {
    if (previous === undefined) delete process.env.NESSIE_CLIENTS_WRITERS
    else process.env.NESSIE_CLIENTS_WRITERS = previous
  })
}

/*
 * The built-in Support agent's template
 * (docs/plans/2026-10-16-website-chat/support-agent.md): the blueprint's
 * instructions word for word, and a policy that leaves on only the Clients
 * channel tools and the knowledge reads.
 */

test('the prompt is the blueprint’s, verbatim', () => {
  const blueprint = readFileSync(
    new URL('../../../docs/plans/2026-10-16-website-chat/support-agent.md', import.meta.url), 'utf8',
  )
  const block = blueprint.split('```\n')[1]?.replace(/\n$/, '')
  assert.equal(SUPPORT_PROMPT, block)
})

test('with the Clients writers held back, the template leaves clients_record off', () => {
  const policy = supportAgentToolPolicy()
  assert.deepEqual(Object.keys(policy).filter((key) => policy[key]).sort(),
    ['clients_handover', 'clients_list', 'clients_read', 'clients_reply', 'clients_service_request',
      'clients_services', 'kb_list', 'kb_page_read', 'kb_search'])
  assert.equal(supportAgentTools().includes('clients_record'), false)
})

test('the policy turns every builtin off except the Clients tools and the knowledge reads', (t) => {
  enableClientsWriters(t)
  const policy = supportAgentToolPolicy()
  assert.deepEqual(Object.keys(policy).filter((key) => policy[key]).sort(),
    ['clients_handover', 'clients_list', 'clients_read', 'clients_record', 'clients_reply', 'clients_service_request',
      'clients_services', 'kb_list', 'kb_page_read', 'kb_search'])
  for (const tool of BUILTIN_TOOL_DEFINITIONS) {
    if (tool.requiresExplicitGrant) {
      assert.equal(tool.id in policy, false, `${tool.id} is granted one at a time, never by a policy key`)
    } else {
      assert.equal(policy[tool.id], supportAgentTools().includes(tool.id), tool.id)
    }
  }
  assert.ok(AgentAvatarBackgroundColorSchema.safeParse(SUPPORT_AGENT_TILE_COLOR).success)
})
