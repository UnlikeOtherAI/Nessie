import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { AgentAvatarBackgroundColorSchema } from '@nessie/schemas'

import {
  SUPPORT_AGENT_TILE_COLOR,
  SUPPORT_AGENT_TOOLS,
  SUPPORT_PROMPT,
  supportAgentToolPolicy,
} from '../src/website-chat-support-template.js'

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

test('the policy turns every builtin off except the Clients tools and the knowledge reads', () => {
  const policy = supportAgentToolPolicy()
  assert.deepEqual(Object.keys(policy).filter((key) => policy[key]).sort(),
    ['clients_handover', 'clients_list', 'clients_read', 'clients_record', 'clients_reply', 'clients_service_request',
      'clients_services', 'kb_list', 'kb_page_read', 'kb_search'])
  for (const tool of BUILTIN_TOOL_DEFINITIONS) {
    if (tool.requiresExplicitGrant) {
      assert.equal(tool.id in policy, false, `${tool.id} is granted one at a time, never by a policy key`)
    } else {
      assert.equal(policy[tool.id], SUPPORT_AGENT_TOOLS.includes(tool.id), tool.id)
    }
  }
  assert.ok(AgentAvatarBackgroundColorSchema.safeParse(SUPPORT_AGENT_TILE_COLOR).success)
})
