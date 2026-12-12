import assert from 'node:assert/strict'
import test from 'node:test'

import { AgentAccessScope } from '@prisma/client'

import { McpScopeError, requireScope } from '../src/mcp/scopes.js'
import { nessieMcpTools } from '../src/mcp/server.js'

// Scopes are what makes an agent credential a slice of an account rather than
// the whole of it, so the property worth pinning is that every tool actually
// asks for one — a tool that forgets is a tool that ignores the grant.

test('a held scope passes and a missing one refuses by name', () => {
  assert.doesNotThrow(() => requireScope(['boards_read'], 'boards_read'))

  assert.throws(
    () => requireScope(['boards_read'], 'boards_write'),
    (error: unknown) => {
      assert.ok(error instanceof McpScopeError)
      assert.equal(error.required, 'boards_write')
      // The message has to tell the agent what to ask for, or the refusal is
      // just a dead end.
      assert.match(error.message, /boards_write/)
      return true
    },
  )
})

/**
 * Tools with a separate authorization decision.
 *
 * `nessie_doc_publish` cannot publish. It opens an approval for a person to
 * answer, so there is no reach to narrow and nothing to refuse — the decision
 * it asks for is the gate. The avatar upload requires its own UOA grant bound
 * to one connection and team, exercised through the MCP endpoint suite.
 */
const SEPARATE_AUTHORIZATION_TOOLS = ['nessie_doc_publish', 'nessie_team_avatar_upload']

test('every tool that does work refuses without its scope', async () => {
  const tools = nessieMcpTools().filter((tool) => !SEPARATE_AUTHORIZATION_TOOLS.includes(tool.name))
  assert.ok(tools.length > 0)

  for (const tool of tools) {
    // An empty credential holds nothing, so every tool must refuse.
    await assert.rejects(
      () => tool.run(
        { scopes: [] } as never,
        {},
      ),
      (error: unknown) => {
        assert.ok(
          error instanceof McpScopeError,
          `${tool.name} did not check a scope before doing work`,
        )
        return true
      },
      `${tool.name} must refuse a credential holding no scopes`,
    )
  }
})

test('read scopes never imply write ones', () => {
  const readOnly = ['boards_read', 'documents_read'] as const
  assert.throws(() => requireScope([...readOnly], 'boards_write'), McpScopeError)
  assert.throws(() => requireScope([...readOnly], 'documents_write'), McpScopeError)
})

test('coding execution and history reading never imply each other', () => {
  assert.throws(() => requireScope(['coding_sessions_execute'], 'coding_sessions_read'), McpScopeError)
  assert.throws(() => requireScope(['coding_sessions_read'], 'coding_sessions_execute'), McpScopeError)
  assert.doesNotThrow(() => requireScope(['coding_sessions_execute'], 'coding_sessions_execute'))
  assert.doesNotThrow(() => requireScope(['coding_sessions_read'], 'coding_sessions_read'))
})

test('the tool set covers boards and documents, publishing included', () => {
  const names = nessieMcpTools().map((tool) => tool.name)

  for (const expected of [
    'nessie_board_list',
    'nessie_board_get',
    'nessie_task_get',
    'nessie_task_create',
    'nessie_task_update',
    'nessie_task_move',
    'nessie_space_list',
    'nessie_space_create',
    'nessie_doc_list',
    'nessie_doc_search',
    'nessie_doc_versions',
    'nessie_doc_get',
    'nessie_doc_public_link_get',
    'nessie_doc_public_link_list',
    'nessie_doc_public_link_revoke',
    'nessie_doc_public_links_policy_get',
    'nessie_doc_public_links_policy_set',
    'nessie_doc_create',
    'nessie_doc_file_create',
    'nessie_doc_update',
    'nessie_doc_publish',
    'nessie_doc_source_read',
    'nessie_doc_source_update',
    'nessie_doc_package_read',
    'nessie_doc_package_edit',
  ]) {
    assert.ok(names.includes(expected), `${expected} is missing from the tool set`)
  }
})

test('publishing takes no scope, because it grants nothing', () => {
  // "Agents draft; only a human may publish" used to survive here because
  // publishing had its own scope — a tick at pairing time. That decided, once
  // and for ninety days, a question this product asks per document, so the
  // scope is gone: `nessie_doc_publish` opens an approval instead. A tool that
  // cannot publish needs no permission to ask.
  const publish = nessieMcpTools().find((tool) => tool.name === 'nessie_doc_publish')
  assert.ok(publish)
  assert.ok(
    !Object.keys(AgentAccessScope).includes('documents_publish'),
    'documents_publish must not come back as a scope',
  )
})
