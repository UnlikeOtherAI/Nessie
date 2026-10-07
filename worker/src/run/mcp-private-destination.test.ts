import assert from 'node:assert/strict'
import test from 'node:test'
import { buildMcpToolset } from './mcp-toolset.js'
import { currentAllowedGrantFor, makeMcpPrisma, mcpActorContext, type RowSeed } from './mcp-toolset-fixtures.js'
import { createConsumedSourceSink } from './execute/disclosure-basis.js'

const personalRow = (): RowSeed => ({ id: 'personal', toolName: 'get_workspace',
  scopeType: 'user', scopeId: 'user-1', authMethod: 'oauth2', authConfig: { method: 'oauth2' },
  credentialRef: 'synthetic-personal-reference', annotations: { readOnlyHint: true } })

const fixture = async (input: {
  row?: RowSeed
  authors?: Array<string | null>
  effectiveUserId?: string
  overrides?: Parameters<typeof makeMcpPrisma>[1]
} = {}) => {
  const row = input.row ?? personalRow()
  const sink = createConsumedSourceSink()
  for (const author of input.authors ?? ['user-1']) {
    sink.addPrivateConversationSource({ sourceChannelId: `private-${author}`, sourceAuthorUserId: author })
  }
  const actor = mcpActorContext({ effectiveUserId: input.effectiveUserId ?? 'user-1' })
  let calls = 0
  const toolset = await buildMcpToolset(makeMcpPrisma([row], input.overrides), 'org-1', null, actor,
    { agentId: 'agent-1', agentKind: 'shared', channelId: 'channel-1' },
    { organizationId: 'org-1', actorId: 'agent-1' }, {
      consumedSources: sink, secretResolver: { resolve: async () => 'synthetic-secret' },
      dispatchMcpTool: async () => { calls += 1; return { output: 'done', raw: null, success: true } },
    })
  const dispatch = async () => {
    const entry = toolset.entries[0]
    assert.ok(entry)
    return toolset.dispatch(entry.exposedName, {})
  }
  return { row, sink, actor, toolset, dispatch, calls: () => calls }
}

test('a shared agent dispatches to the private author\'s own OAuth account and stamps its output', async () => {
  const f = await fixture()
  assert.equal(f.toolset.entries[0]?.personalCredentialOwnerUserId, 'user-1')
  assert.equal((await f.dispatch()).success, true)
  assert.equal(f.calls(), 1)
  assert.ok(f.sink.list().some(scope => scope.scopeType === 'user' && scope.scopeId === 'user-1'))
})

test('a read hint and read-shaped name never export unknown, foreign or mixed private authors', async () => {
  for (const authors of [[null], ['user-2'], ['user-1', 'user-2']]) {
    const f = await fixture({ authors })
    assert.equal((await f.dispatch()).success, false)
    assert.equal(f.calls(), 0)
  }
})

test('requester identity cannot use another person\'s private connection', async () => {
  const f = await fixture({ effectiveUserId: 'user-2', authors: ['user-2'] })
  assert.deepEqual(f.toolset.entries, [])
  assert.equal(f.calls(), 0)
})

test('a shared API-key destination stays fenced, while nonprivate dispatch is unchanged', async () => {
  const row: RowSeed = { ...personalRow(), scopeType: 'team', scopeId: 'team-1',
    authMethod: 'api_key', authConfig: { method: 'api_key', headerName: 'X-Key', valuePrefix: '' } }
  const privateRun = await fixture({ row })
  assert.equal(privateRun.toolset.entries[0]?.personalCredentialOwnerUserId, null)
  assert.equal((await privateRun.dispatch()).success, false)
  assert.equal(privateRun.calls(), 0)
  const publicRun = await fixture({ row, authors: [] })
  assert.equal((await publicRun.dispatch()).success, true)
  assert.equal(publicRun.calls(), 1)
})

test('a personal override proves the destination, and removing it refuses the next call', async () => {
  const overrides = { credentialOverrideRef: 'synthetic-user-override', credentialOverrideUserId: 'user-1' }
  const row = { ...personalRow(), scopeType: 'team', scopeId: 'team-1', credentialRef: null }
  const f = await fixture({ row, overrides })
  assert.equal(f.toolset.entries[0]?.personalCredentialOwnerUserId, 'user-1')
  assert.equal((await f.dispatch()).success, true)
  overrides.credentialOverrideRef = ''
  assert.equal((await f.dispatch()).success, false)
  assert.equal(f.calls(), 1)
})

test('a shared principal override on a personal installation proves no personal credential owner', async () => {
  const f = await fixture({ row: { ...personalRow(), authMethod: 'api_key',
    authConfig: { method: 'api_key', headerName: 'X-Key', valuePrefix: '' } },
    overrides: { credentialOverrideRef: 'synthetic-agent-override', credentialOverrideUserId: 'agent-1' } })
  assert.equal(f.toolset.entries[0]?.personalCredentialOwnerUserId, null)
  assert.equal((await f.dispatch()).success, false)
  assert.equal(f.calls(), 0)
})

test('a person-scoped installation without an actual credential proves no personal destination', async () => {
  const f = await fixture({ row: { ...personalRow(), authMethod: 'none', authConfig: { method: 'none' },
    credentialRef: null } })
  assert.equal(f.toolset.entries[0]?.personalCredentialOwnerUserId, null)
  assert.equal((await f.dispatch()).success, false)
  assert.equal(f.calls(), 0)
})

test('fresh private provenance is checked after schemas load', async () => {
  const f = await fixture()
  f.sink.addPrivateConversationSource({ sourceChannelId: 'foreign-dm', sourceAuthorUserId: 'user-2' })
  assert.equal((await f.dispatch()).success, false)
  assert.equal(f.calls(), 0)
})

test('replacing the admitted account owner refuses before transport', async () => {
  const f = await fixture()
  f.row.scopeId = 'user-2'
  f.actor.actionContext.effectiveUserId = mcpActorContext({ effectiveUserId: 'user-2' }).actionContext.effectiveUserId
  assert.equal((await f.dispatch()).success, false)
  assert.equal(f.calls(), 0)
})

test('changing connection scope cannot reuse a loaded personal operation', async () => {
  const f = await fixture()
  f.row.scopeType = 'team'
  f.row.scopeId = 'team-1'
  assert.equal((await f.dispatch()).success, false)
  assert.equal(f.calls(), 0)
})

test('scope changes between registry and credential reads cannot mislabel a shared default as personal', async () => {
  const row = personalRow()
  let reads = 0
  const f = await fixture({ row, overrides: { onCredentialInstanceLookup: () => {
    reads += 1
    if (reads === 2) {
      row.scopeType = 'team'
      row.scopeId = 'team-1'
      row.authMethod = 'api_key'
      row.authConfig = { method: 'api_key', headerName: 'X-Key', valuePrefix: '' }
    }
  } } })
  assert.equal(f.toolset.entries[0]?.personalCredentialOwnerUserId, 'user-1')
  assert.equal((await f.dispatch()).success, false)
  assert.equal(f.calls(), 0)
  assert.equal(reads, 2, 'the scope changed on the credential resolver\'s own fresh read')
})

test('revoking an exact descriptor grant refuses despite a personal override', async () => {
  const row: RowSeed = { ...personalRow(), scopeType: 'team', scopeId: 'team-1', credentialRef: null,
    requiresExplicitGrant: true }
  row.grants = [currentAllowedGrantFor(row)]
  const f = await fixture({ row, overrides: { credentialOverrideRef: 'synthetic-user-override' } })
  row.grants = []
  assert.equal((await f.dispatch()).success, false)
  assert.equal(f.calls(), 0)
})

test('a sibling team\'s connection remains unavailable, even with a personal credential override', async () => {
  const f = await fixture({ row: { ...personalRow(), scopeType: 'team', scopeId: 'team-2' },
    overrides: { credentialOverrideRef: 'synthetic-user-override', accessibleTeamIds: ['team-1', 'team-2'] } })
  assert.deepEqual(f.toolset.entries, [])
  assert.equal(f.calls(), 0)
})

test('loss of live team reach between load and dispatch refuses the personal override', async () => {
  const teams = ['team-1']
  const f = await fixture({ row: { ...personalRow(), scopeType: 'team', scopeId: 'team-1' },
    overrides: { accessibleTeamIds: teams, credentialOverrideRef: 'synthetic-user-override' } })
  teams.length = 0
  assert.equal((await f.dispatch()).success, false)
  assert.equal(f.calls(), 0)
})
