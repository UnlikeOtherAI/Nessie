import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

// Pair the external test writer through the same device flow as an installed program.
export async function withDocumentMcpWriter(apiUrl, call, run) {
  const post = async (path, body) => {
    const response = await fetch(apiUrl + path, { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    assert.ok(response.ok, path + ' returned ' + response.status)
    return response.json()
  }
  const scopes = ['documents_read', 'documents_write']
  const label = 'Document live window ' + randomUUID()
  const device = await post('/mcp/auth/device', { clientName: label, scopes })
  await call('/api/v1/integrations/mcp/agent-access/decide', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ approve: true, scopes, userCode: device.user_code }) })
  const issued = await post('/mcp/auth/token', { deviceCode: device.device_code, label })
  const client = new Client({ name: 'document-window-test', version: '1' })
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', apiUrl), {
      requestInit: { headers: { Authorization: 'Bearer ' + issued.access_token } },
    }))
    await run(async (name, args) => {
      const result = await client.callTool({ name, arguments: args })
      assert.ok(!result.isError, name + ' failed')
      return JSON.parse(result.content.find(block => block.type === 'text').text)
    })
  } finally {
    try { await client.close() } finally {
      const { credentials } = await call('/api/v1/integrations/mcp/agent-access/credentials')
      const credential = credentials.find(entry => entry.label === label)
      assert.ok(credential, 'locate the paired test writer for revocation')
      await call('/api/v1/integrations/mcp/agent-access/credentials/' + credential.id + '/revoke', { method: 'POST' })
    }
  }
}
