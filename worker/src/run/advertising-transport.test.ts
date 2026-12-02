import assert from 'node:assert/strict'
import { generateKeyPairSync, verify } from 'node:crypto'
import test from 'node:test'
import { deepCrmArgumentsSha256, type UoaDelegatedIdentitySettings, type safeFetch } from '@nessie/runtime'
import { ADGOES_MCP, ADGOES_ORIGIN, advertisingFetch } from './advertising-transport.js'
import { advertisingWrite } from './advertising-toolset.js'

test('controller discovery, reads and writes bind the actual RPC, client, args and delegated person', async () => {
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const settings: UoaDelegatedIdentitySettings = { authBaseUrl: 'https://issuer.example', clientSecret: 'fixture',
    configUrl: 'https://source.example/config', sourceDomain: 'source.example', kid: 'fixture',
    privateKeyPem: key.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() }
  const identity = { subject: 'person', tokenVersion: 1, organizationId: 'org', teamId: 'team' }
  const provenance = { agentId: 'ad-agent', runId: 'run', toolCallId: 'one', requestId: 'human-request' }
  const args = { projectId: 'chosen', campaignId: 'ad', budget: 20, expectedUpdatedAt: '2026-11-01T12:00:00.000Z' }
  const claims: Array<Record<string, unknown>> = []
  const token = 'header.' + Buffer.from(JSON.stringify({ jti: 'delegation', tv: 1 })).toString('base64url') + '.sig'
  let exchangeCompleted = false
  const send: typeof safeFetch = async (url, options, policy) => {
    assert.equal(policy?.maxRedirects, 0)
    if (String(url).startsWith(settings.authBaseUrl + '/auth/token?')) {
      const request = JSON.parse(String(options?.body))
      assert.equal(request.resource, ADGOES_ORIGIN)
      assert.equal(request.scope, 'ai.invoke')
      assert.equal(request.product, 'nessie')
      exchangeCompleted = true
      return Response.json({ access_token: token })
    }
    assert.equal(String(url), ADGOES_MCP)
    const headers = new Headers(options?.headers)
    assert.equal(headers.has('Authorization'), false)
    assert.equal(headers.has('Cookie'), false)
    assert.equal(headers.get('X-UOA-Delegation'), token)
    const [head, payload, sig] = headers.get('X-Nessie-Context')!.split('.') as [string, string, string]
    assert.equal(verify('RSA-SHA256', Buffer.from(head + '.' + payload), key.publicKey, Buffer.from(sig, 'base64url')), true)
    claims.push(JSON.parse(Buffer.from(payload, 'base64url').toString()))
    return Response.json({})
  }
  const tool = 'adgoes_campaign_update'
  const signed = advertisingFetch({ settings, identity, provenance, send,
    assertCallAllowed: async () => undefined, call: { tool, args, approved: true } })
  const post = (method: string, params?: unknown) => signed(ADGOES_MCP,
    { method: 'POST', headers: { Authorization: 'Bearer never-forward', Cookie: 'session=never-forward' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  await post('tools/list')
  await assert.rejects(post('tools/call', { name: tool, arguments: { ...args, projectId: 'other' } }))
  await assert.rejects(post('tools/call', { name: tool, arguments: { ...args, expectedUpdatedAt: '2026-11-02T12:00:00.000Z' } }))
  await post('tools/call', { name: tool, arguments: args })
  await assert.rejects(post('tools/call', { name: tool, arguments: args }))
  await assert.rejects(signed('https://other.example/mcp', { method: 'POST', body: '{}' }))
  exchangeCompleted = false
  const revoked = advertisingFetch({ settings, identity, provenance, send, call: { tool, args, approved: true },
    assertCallAllowed: async name => {
      assert.equal(name, tool)
      assert.equal(exchangeCompleted, true)
      throw new Error('Revoked during exchange')
    } })
  await assert.rejects(revoked(ADGOES_MCP, { method: 'POST', body: JSON.stringify({
    jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: tool, arguments: args },
  }) }), /Revoked during exchange/)
  assert.equal(claims.length, 2)
  const [list, change] = claims
  assert.ok(list && change)
  assert.equal(list.method, 'tools/list')
  assert.equal(list.approved, undefined)
  assert.equal(list.projectId, undefined)
  assert.equal(change.sub, identity.subject)
  assert.equal(change.teamId, identity.teamId)
  assert.equal(change.orgId, identity.organizationId)
  assert.equal(change.delegation_jti, 'delegation')
  assert.equal(change.aud, ADGOES_ORIGIN)
  assert.equal(change.tool, tool)
  assert.equal(change.approved, true)
  assert.equal(change.projectId, args.projectId)
  assert.equal(change.args_sha256, deepCrmArgumentsSha256(args))
  assert.notEqual(change.jti, list.jti)
  let conflict = false
  const changed = advertisingFetch({ settings, identity, provenance, call: { tool, args, approved: true },
    assertCallAllowed: async () => undefined, onConflict: () => { conflict = true },
    send: async (url, options, policy) => String(url) === ADGOES_MCP ? new Response(null, { status: 409 }) :
      send(url, options, policy) })
  const rejected = await changed(ADGOES_MCP, { method: 'POST', body: JSON.stringify({
    jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: tool, arguments: args },
  }) })
  assert.equal(rejected.status, 409)
  assert.equal(conflict, true)
})

test('only known, advertised reads can run without exact approval', () => {
  const tool = { name: 'adgoes_projects_list', inputSchema: {}, annotations: { readOnlyHint: true } }
  assert.equal(advertisingWrite(tool), false)
  assert.equal(advertisingWrite({ ...tool, annotations: {} }), true)
  assert.equal(advertisingWrite({ ...tool, name: 'adgoes_campaign_update' }), true)
  assert.equal(advertisingWrite({ ...tool, name: 'adgoes_new_operation' }), true)
})
