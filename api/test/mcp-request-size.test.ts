import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { MCP_REQUEST_MAX_BYTES } from '../src/routes/mcp-endpoint.js'
import { SPREADSHEET_IMPORT_LIMITS } from '@nessie/knowledge'

// The spreadsheet import tool accepts workbooks up to 16 MiB. The route, and the nessie.works proxy in
// front of it, must both take a request carrying that much base64, or the
// promise is a 413: under Fastify's default 1 MiB it was, above ~750 KB.
const base64Bytes = Math.ceil(SPREADSHEET_IMPORT_LIMITS.maxImportBytes / 3) * 4

test('the MCP route takes the largest attachment a tool accepts', () => {
  assert.ok(MCP_REQUEST_MAX_BYTES > base64Bytes + 64 * 1024, 'room for the JSON-RPC envelope')
})

test('the nessie.works proxy takes at least what the route does', () => {
  const nginx = readFileSync(new URL('../../infrastructure/docker/web-nginx.conf', import.meta.url), 'utf8')
  const limits = [...nginx.matchAll(/location (?:= \/mcp|\^~ \/mcp\/teams\/) \{\s+client_max_body_size\s+(\d+)m;/g)]
  assert.equal(limits.length, 2)
  for (const limit of limits) assert.ok(Number(limit[1]) * 1024 * 1024 >= MCP_REQUEST_MAX_BYTES)
})
