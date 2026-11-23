import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'

import { issueUoaAgentGrant, renewUoaAgentGrant, revokeUoaAgentGrant, agentGrantResource } from '../src/uoa-agent-grant.js'
import { UoaOrgRequestRejectedError } from '../src/uoa-org-request.js'

const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
const settings = { authBaseUrl: 'https://auth.example', clientSecret: 'secret',
  configUrl: 'https://nessie.example/config', kid: 'test', sourceDomain: 'nessie.example',
  privateKeyPem: keys.privateKey.export({ format: 'pem', type: 'pkcs1' }).toString(),
  assuranceResolver: async () => 'session-reference-from-a-live-sign-in' }
const identity = { organizationId: 'org-a', subject: 'person', teamId: 'team-a', tokenVersion: 3,
  assuranceCredentialId: randomUUID() }
const resolveHost = async () => ['93.184.216.34']

test('issue signs with the live session proof and sends the exact grant binding', async () => {
  const requestId = randomUUID()
  let seen: { url: string; body: Record<string, unknown> } | undefined
  const issued = await issueUoaAgentGrant(settings, identity,
    { requestId, connectionId: 'credential-1', resource: agentGrantResource('https://api.nessie.example/') },
    { resolveHost, fetchImpl: async (url: URL, init: RequestInit) => {
      seen = { url: url.toString(), body: JSON.parse(String(init.body)) }
      return new Response(JSON.stringify({ grant_handle: 'handle-1', idle_expires_at: '2027-02-20T00:00:00.000Z',
        expires_at: '2027-02-20T00:00:00.000Z' }), { status: 201 })
    } })
  assert.equal(issued.handle, 'handle-1')
  assert.equal(issued.expiresAt.toISOString(), '2027-02-20T00:00:00.000Z')
  const url = new URL(seen!.url)
  assert.equal(url.pathname, '/auth/agent-grants')
  assert.equal(url.searchParams.get('config_url'), 'https://nessie.example/config')
  assert.equal(seen?.body.request_id, requestId)
  assert.equal(seen?.body.resource, 'https://api.nessie.example/mcp')
  assert.equal(seen?.body.product, 'nessie')
  const claims = JSON.parse(Buffer.from(String(seen?.body.subject_token).split('.')[1]!, 'base64url').toString())
  assert.equal(claims.assurance_ref, 'session-reference-from-a-live-sign-in')
  assert.equal(claims.aud, 'https://auth.example/auth/agent-grants')
})

test('renew reports the live role and deadline, and a refusal is a rejection', async () => {
  let touched: unknown
  const renewal = await renewUoaAgentGrant(settings, { handle: 'handle-1', requestId: randomUUID(), touch: true },
    { resolveHost, fetchImpl: async (_url: URL, init: RequestInit) => {
      touched = JSON.parse(String(init.body)).touch
      return new Response(JSON.stringify({ idle_expires_at: '2027-03-01T00:00:00.000Z',
        expires_at: '2027-03-01T00:00:00.000Z', org: { org_id: 'org-a', org_role: 'member',
          teams: ['team-a'], team_roles: { 'team-a': 'admin' } } }), { status: 200 })
    } })
  assert.equal(touched, true)
  assert.equal(renewal.organizationRole, 'member')
  assert.deepEqual(renewal.teamRoles, { 'team-a': 'admin' })
  assert.deepEqual(renewal.teamIds, ['team-a'])
  await assert.rejects(renewUoaAgentGrant(settings, { handle: 'handle-1', requestId: randomUUID(), touch: false },
    { resolveHost, fetchImpl: async () => new Response(JSON.stringify({ error: 'AGENT_GRANT_UNAVAILABLE' }),
      { status: 403 }) }), (error: unknown) => error instanceof UoaOrgRequestRejectedError && error.statusCode === 403)
})

test('revoke names the grant and its request', async () => {
  let path = ''
  await revokeUoaAgentGrant(settings, { handle: 'handle-1', requestId: 'request-1' }, { resolveHost,
    fetchImpl: async (url: URL) => { path = url.pathname; return new Response('{"revoked":true}', { status: 200 }) } })
  assert.equal(path, '/auth/agent-grants/handle-1/revoke')
})
