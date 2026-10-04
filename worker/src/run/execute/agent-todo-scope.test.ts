import assert from 'node:assert/strict'
import test from 'node:test'

import type { AuthorizedActionContext } from '@nessie/schemas'
import { resolveRunAgentTodoScope } from './delegated-run-scopes.js'
import { privateTodoRecallScopeForTools } from './agent-todo-disclosure.js'
import type { RunContext } from './types.js'

const actor = (userId: string): AuthorizedActionContext => ({
  actor: { actorType: 'user', actorId: userId },
  tenant: { organizationId: 'org' },
  actionContext: { requestId: 'test', effectiveUserId: userId },
}) as AuthorizedActionContext

for (const slug of [null, 'agent-designer', 'dashboard-designer', 'delivery-manager']) {
  test(`${slug ?? 'Personal Assistant'} working state requires its exact requester-private home`, () => {
    const context = {
      agent: { agentKind: slug ? 'shared' : 'personal_assistant', systemSlug: slug },
      channel: { organizationId: 'org', owningTeamId: 'team', systemChannelType: slug ? 'system_agent' : 'personal_assistant',
        dmKey: slug ? `gagent:${slug}:org:alice:team` : 'pa:org:alice:team' },
    } as RunContext
    assert.deepEqual(resolveRunAgentTodoScope(context, actor('alice')), { principalUserId: 'alice', teamId: 'team' })
    assert.deepEqual(privateTodoRecallScopeForTools(resolveRunAgentTodoScope(context, actor('alice')),
      'home', new Set(['todo_start'])), { principalUserId: 'alice', homeChannelId: 'home' })
    assert.equal(resolveRunAgentTodoScope(context, actor('bob')), null)
    assert.equal(resolveRunAgentTodoScope(context, undefined), null)
    assert.equal(resolveRunAgentTodoScope({ ...context,
      channel: { ...context.channel, dmKey: `${context.channel.dmKey}:suffix` } }, actor('alice')), null)
    assert.equal(resolveRunAgentTodoScope({ ...context,
      channel: { ...context.channel, systemChannelType: null } }, actor('alice')), null)
    // Persisted scheduled/queued provenance is the same trusted identity; no live-turn privilege is added.
    assert.deepEqual(resolveRunAgentTodoScope(context, JSON.parse(JSON.stringify(actor('alice')))),
      { principalUserId: 'alice', teamId: 'team' })
  })
}

test('ordinary agents retain their shared inventory without inventing a principal', () => {
  assert.deepEqual(resolveRunAgentTodoScope({ agent: { agentKind: 'shared' }, channel: { owningTeamId: 'team' } } as RunContext,
    actor('alice')), { principalUserId: null, teamId: 'team' })
})
