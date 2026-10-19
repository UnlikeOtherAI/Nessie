import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { MCP_REQUEST_MAX_BYTES } from '../src/routes/mcp-endpoint.js'
import { MCP_ATTACHMENT_MAX_BYTES } from '../src/mcp/tools/task-activity.js'

// The attach tool promises 10 MiB. The route, and the nessie.works proxy in
// front of it, must both take a request carrying that much base64, or the
// promise is a 413: under Fastify's default 1 MiB it was, above ~750 KB.
const base64Bytes = Math.ceil(MCP_ATTACHMENT_MAX_BYTES / 3) * 4

test('the MCP route takes the largest attachment a tool accepts', () => {
  assert.ok(MCP_REQUEST_MAX_BYTES > base64Bytes + 64 * 1024, 'room for the JSON-RPC envelope')
})

test('the nessie.works proxy takes at least what the route does', () => {
  const nginx = readFileSync(new URL('../../infrastructure/docker/web-nginx.conf', import.meta.url), 'utf8')
  const limit = /client_max_body_size\s+(\d+)m;/.exec(nginx)
  assert.ok(limit, 'web-nginx.conf sets client_max_body_size in megabytes')
  assert.ok(Number(limit[1]) * 1024 * 1024 >= MCP_REQUEST_MAX_BYTES)
})
