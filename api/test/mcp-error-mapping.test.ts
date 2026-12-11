import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { FastifyReply } from 'fastify'

import type { McpConnection } from '../src/mcp/connection-teams.js'
import { buildNessieMcpServer } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { sendMcpError } from '../src/routes/mcp/shared.js'
import {
  MCP_CATALOG_ERROR_CODES,
  McpCatalogError,
  MCP_INSTANCE_ERROR_CODES,
  McpInstanceError,
} from '@nessie/mcp-manage'
import {
  MCP_OAUTH_ERROR_CODES,
  McpOAuthError,
} from '@nessie/mcp-manage'

/**
 * Task #39 — pin the HTTP status mapping for catalog/OAuth lifecycle errors.
 *
 * `INVALID_TRANSITION` (catalog) and `NOT_OAUTH2` (oauth) describe a resource
 * that exists but is in a state that disallows the requested mutation —
 * RFC 7231 §6.5.8 calls that a conflict (409), not a payload validation
 * failure (400). The prior mapping returned 400 for both, which made clients
 * unable to distinguish "your request is malformed" from "the server is in
 * the wrong state to honour your request".
 */

type CapturedReply = {
  reply: FastifyReply
  status?: number
  payload?: { error?: { code?: string; message?: string } }
}

const makeReplyStub = (): CapturedReply => {
  const captured: CapturedReply = { reply: undefined as unknown as FastifyReply }
  const reply = {
    code(status: number) {
      captured.status = status
      return this
    },
    send(payload: unknown) {
      captured.payload = payload as CapturedReply['payload']
      return this
    },
  }
  captured.reply = reply as unknown as FastifyReply
  return captured
}

test('sendMcpError maps catalog INVALID_TRANSITION → HTTP 409', () => {
  const cap = makeReplyStub()
  const handled = sendMcpError(
    cap.reply,
    new McpCatalogError(
      MCP_CATALOG_ERROR_CODES.INVALID_TRANSITION,
      'cannot publish a deprecated entry',
    ),
  )
  assert.equal(handled, true)
  assert.equal(cap.status, 409)
  assert.equal(cap.payload?.error?.code, MCP_CATALOG_ERROR_CODES.INVALID_TRANSITION)
})

test('sendMcpError maps catalog DUPLICATE_NAME → HTTP 409 (regression guard)', () => {
  const cap = makeReplyStub()
  sendMcpError(
    cap.reply,
    new McpCatalogError(MCP_CATALOG_ERROR_CODES.DUPLICATE_NAME, 'dup'),
  )
  assert.equal(cap.status, 409)
})

test('sendMcpError maps catalog AUTH_CONFIG_INVALID → HTTP 400 (regression guard)', () => {
  const cap = makeReplyStub()
  sendMcpError(
    cap.reply,
    new McpCatalogError(MCP_CATALOG_ERROR_CODES.AUTH_CONFIG_INVALID, 'bad'),
  )
  assert.equal(cap.status, 400)
})

test('sendMcpError maps OAuth NOT_OAUTH2 → HTTP 409', () => {
  const cap = makeReplyStub()
  const handled = sendMcpError(
    cap.reply,
    new McpOAuthError(
      MCP_OAUTH_ERROR_CODES.NOT_OAUTH2,
      'catalog entry uses authMethod=none, not oauth2',
    ),
  )
  assert.equal(handled, true)
  assert.equal(cap.status, 409)
  assert.equal(cap.payload?.error?.code, MCP_OAUTH_ERROR_CODES.NOT_OAUTH2)
})

test('sendMcpError maps OAuth STATE_INVALID → HTTP 400 (regression guard)', () => {
  const cap = makeReplyStub()
  sendMcpError(
    cap.reply,
    new McpOAuthError(MCP_OAUTH_ERROR_CODES.STATE_INVALID, 'bad state'),
  )
  assert.equal(cap.status, 400)
})

test('sendMcpError maps OAuth TOKEN_EXCHANGE_FAILED → HTTP 502 (regression guard)', () => {
  const cap = makeReplyStub()
  sendMcpError(
    cap.reply,
    new McpOAuthError(MCP_OAUTH_ERROR_CODES.TOKEN_EXCHANGE_FAILED, 'upstream 500'),
  )
  assert.equal(cap.status, 502)
})

test('provider authentication and access errors cannot trigger Nessie session renewal', () => {
  for (const code of [
    MCP_INSTANCE_ERROR_CODES.PROBE_AUTH_REJECTED,
    MCP_INSTANCE_ERROR_CODES.PROBE_ACCESS_DENIED,
  ]) {
    const cap = makeReplyStub()
    assert.equal(sendMcpError(cap.reply, new McpInstanceError(code, 'Provider refused access')), true)
    assert.equal(cap.status, 424)
    assert.equal(cap.payload?.error?.code, code)
  }
})

test('MC-V3: a runner call with a bad argument is answered with the parameter’s path, and nothing runs', async (t) => {
  // The runner used to throw its input error as a protocol error, which reached the model as one line
  // ("Invalid datetime") with no code, no parameter and no way to act on it. It is now a structured
  // result like every tool refusal. docs/plans/2026-12-10-mcp-sections-and-skills/evals.md
  let entered = 0
  const connection: McpConnection = {
    teams: [], scopes: ['boards_write', 'documents_read'],
    contextIn: async () => {
      entered++
      // No project to reach: a call that gets this far answers by the tool's own rules.
      return { context: { scopes: ['boards_write', 'documents_read'], isProjectAccessibleToActor: async () => false,
      } as unknown as McpToolContext }
    },
  }
  const server = buildNessieMcpServer(connection)
  const client = new Client({ name: 'input-error', version: '1' })
  const [caller, service] = InMemoryTransport.createLinkedPair()
  await server.connect(service)
  await client.connect(caller)
  t.after(async () => { await client.close(); await server.close() })
  const run = async (runner: 'read' | 'write' | 'delete', name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name: `nessie_tool_run_${runner}`, arguments: { name, arguments: args } })
    const text = (result.content as { text: string }[]).map((part) => part.text).join('')
    return { isError: result.isError === true, text, payload: JSON.parse(text) as Record<string, unknown> }
  }
  const projectId = randomUUID()
  const create = (args: Record<string, unknown>) => run('write', 'nessie_task_create', { projectId, title: 'Due today', ...args })
  const INPUT_INVALID = {
    code: 'MCP_TOOL_INPUT_INVALID', name: 'nessie_task_create', section: 'projects',
    error: 'The arguments do not fit nessie_task_create. Each issue names a parameter; read the tool’s inputs with '
      + 'nessie_tool_section_get and tools set to its name.',
  }

  // A non-date string where a date is required (Step 5 accepts date-only strings like 2026-12-10).
  const badDate = await create({ dueDate: 'not-a-date' })
  assert.equal(badDate.isError, true)
  assert.match(badDate.text, /MCP_TOOL_INPUT_INVALID/)
  assert.equal(badDate.payload.code, INPUT_INVALID.code)
  assert.equal(badDate.payload.name, INPUT_INVALID.name)
  assert.equal(badDate.payload.section, INPUT_INVALID.section)
  assert.deepEqual((badDate.payload.issues as { path: string }[]).map((issue) => issue.path), ['dueDate'])

  // Paths are written as the arguments are, and several issues come back together.
  const nested = await create({ dueDate: 'yesterday', labelIds: ['not-an-id', randomUUID()] })
  assert.deepEqual(
    (nested.payload.issues as { path: string }[]).map((issue) => issue.path).sort(),
    ['dueDate', 'labelIds[0]'],
  )

  // The answer names the section to read about the tool, whichever section it is in.
  const versions = await run('read', 'nessie_doc_versions', { pageId: 'nope' })
  assert.equal(versions.payload.code, 'MCP_TOOL_INPUT_INVALID')
  assert.equal(versions.payload.name, 'nessie_doc_versions')
  assert.equal(versions.payload.section, 'documents')
  assert.deepEqual(versions.payload.issues, [{ path: 'pageId', message: 'Invalid uuid' }])

  // No effect: a refused call never enters a team.
  assert.equal(entered, 0)

  // The matched allow: the same call with a full date-time is not an input error and reaches the tool,
  // which answers by its own rules (here: no project to reach).
  const allowed = await create({ dueDate: '2026-12-10T10:00:00.000Z' })
  assert.equal(allowed.payload.code, undefined)
  assert.equal(allowed.payload.error, 'Project not found, or not one this account can reach.')
  assert.equal(entered, 1)
})
