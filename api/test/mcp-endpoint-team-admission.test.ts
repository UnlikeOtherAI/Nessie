import assert from 'node:assert/strict'
import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto'
import test from 'node:test'
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv'
import Fastify from 'fastify'
import type { AgentAccessScope, PrismaClient } from '@prisma/client'
import { createUoaAssuranceResolver, encryptWithKeyRing, toEncryptionKeyRing,
  UoaAssuranceUnavailableError, UoaOrgRequestRejectedError, type PinnedFetch } from '@nessie/runtime'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'
import { T3_CATALOG_TOOL_OPERATIONS } from '@nessie/schemas/t3-session/catalog'

import { nessieMcpTools } from '../src/mcp/server.js'
import { registerMcpAgentConsentRoutes } from '../src/routes/mcp-agent-consent.js'
import { registerMcpEndpointRoutes } from '../src/routes/mcp-endpoint.js'
import type { RouteDeps } from '../src/routes/types.js'
import { authorizeUoaRequest } from '../src/services/uoa-request-authorization.js'

const ORG = '71000000-0000-4000-8000-000000000001'
const PROJECT = '71000000-0000-4000-8000-000000000002'
const HOME = '71000000-0000-4000-8000-000000000003'
const OTHER = '71000000-0000-4000-8000-000000000004'
const USER = '71000000-0000-4000-8000-000000000005'
const identityFor = (teamId: string): UoaSessionIdentity => ({ subject: 'caller', organizationId: 'uoa-org',
  teamId: `uoa-${teamId}`, tokenVersion: 7, assuranceCredentialId: teamId.replace('71000000', '72000000') })
const privateKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  format: 'pem', type: 'pkcs8',
})
Object.assign(process.env, {
  UOA_BASE_URL: 'https://uoa.test', UOA_CLIENT_SECRET: 'synthetic-client-secret',
  UOA_CONFIG_JWT_KID: 'test-key', UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKey).toString('base64'),
  UOA_CONFIG_URL: 'https://nessie.test/uoa/config.jwt', UOA_DOMAIN: 'nessie.test',
  UOA_JWKS_URL: 'https://nessie.test/.well-known/jwks.json', UOA_REDIRECT_URL: 'https://nessie.test/auth/callback',
})

const fixture = async (multipleTeams = false, avatarGrant = false) => {
  let custody: 'available' | 'unavailable' | 'revoked' = 'available'
  const unavailableTeams = new Set<string>()
  const custodyReads: string[] = []
  const upstreamReads: string[] = []
  const admitted: AuthorizedActionContext[] = []
  const catalogReads: unknown[] = []
  const protectedLaunchAccess: string[] = []
  const forbiddenLaunchAccess = (table: string) => async () => {
    protectedLaunchAccess.push(table)
    throw new Error('Unadmitted launch must not inspect persisted attempts or runtime')
  }
  let scopes: AgentAccessScope[] = ['boards_read']
  const deniedDevTeams = new Set<string>()
  const avatarProofs: Record<string, unknown>[] = []
  const avatarStatuses: number[] = []
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j+DcAAAAASUVORK5CYII=', 'base64')
  const encryptionKeyRing = 'synthetic-team-avatar-key-for-isolated-test'
  const grantRow = { ...identityFor(HOME), id: identityFor(HOME).assuranceCredentialId, kind: 'agent_grant',
    allTeams: false, teamAvatarUpload: avatarGrant, agentGrantRequestId: HOME, revokedAt: null,
    clientDomain: 'nessie.test', expiresAt: new Date(Date.now() + 60_000),
    ...encryptWithKeyRing(toEncryptionKeyRing(encryptionKeyRing), 'uoa.assurance', 'avatar-grant-handle') }
  const teamRow = (id: string) => ({ id, externalOrgId: 'uoa-org', externalTeamId: identityFor(id).teamId,
    project: { deletedAt: null, organizationId: ORG } })
  const prisma = {
    executorT3Relay: { findUnique: forbiddenLaunchAccess('relay') },
    executorT3ExecutionInspection: { findUnique: forbiddenLaunchAccess('inspection') },
    executorT3Delivery: { findUnique: forbiddenLaunchAccess('delivery') },
    executorT3CommandReceipt: { findUnique: forbiddenLaunchAccess('receipt') },
    executorT3Runtime: { findUnique: forbiddenLaunchAccess('runtime') },
    executorT3Environment: { findUnique: async (query: unknown) => { catalogReads.push(query); return null } },
    agentAccessCredential: { updateMany: async () => ({ count: 1 }) },
    agentAccessCredentialTeam: { findMany: async () => multipleTeams
      ? [{ projectId: PROJECT, teamId: OTHER, uoaIdentity: identityFor(OTHER) }] : [] },
    scopedSetting: { findMany: async () => [] },
    guestSetup: { count: async () => 0 },
    teamSectionRule: { findMany: async ({ where }: { where: { teamId: string } }) => deniedDevTeams.has(where.teamId)
      ? [{ subject: '', section: 'dev', allowed: false }] : [] },
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org' }) },
    team: {
      findMany: async () => [{ id: HOME, name: 'Home' }, ...(multipleTeams ? [{ id: OTHER, name: 'Other' }] : [])],
      findUnique: async ({ where }: { where: { id: string } }) => teamRow(where.id),
      findFirst: async ({ where }: { where: { id: string } }) => teamRow(where.id),
    },
    teamMember: { findUnique: async () => null },
    projectMember: { findUnique: async () => null },
    // These teams hold session proofs, resolved through the instance custody fake below; a team
    // holding a UOA agent grant is covered in mcp-agent-team-grant.test.ts.
    user: { findUnique: async () => ({ tokenVersion: 7, uoaSub: 'caller' }) },
    uoaAssuranceCredential: {
      findUnique: async ({ where }: { where: { id: string } }) => where.id === grantRow.id && avatarGrant
        ? grantRow : { kind: 'session' },
      updateMany: async () => ({ count: 0 }),
    },
  } as unknown as PrismaClient
  const actor: AuthorizedActionContext = {
    actionContext: { requestId: 'mcp-admission', agentCredentialId: 'credential', uoaIdentity: identityFor(HOME) },
    actor: { actorType: 'user', actorId: USER, roles: ['owner'] },
    tenant: { organizationId: ORG, projectId: PROJECT, teamId: HOME },
  }
  const authorizeUoa: RouteDeps['authorizeUoa'] = (org, identity) => authorizeUoaRequest(org, identity, {
    assuranceResolver: async scope => {
      custodyReads.push(scope.assuranceCredentialId!)
      assert.equal(scope.assuranceCredentialId, identityFor(scope.teamId.slice(4)).assuranceCredentialId)
      assert.equal(scope.subject, 'caller')
      assert.equal(scope.organizationId, 'uoa-org')
      assert.equal(scope.tokenVersion, 7)
      if (custody === 'unavailable' || unavailableTeams.has(scope.teamId)) {
        throw new UoaAssuranceUnavailableError('custody temporarily unavailable')
      }
      if (custody === 'revoked') throw new UoaOrgRequestRejectedError('proof revoked', 403, 'SSO_TEAM_REAUTH_REQUIRED')
      return `synthetic-${scope.teamId}`
    },
    resolveHost: async () => ['93.184.216.34'],
    fetchImpl: (async (_url, init) => {
      const assertion = new Headers(init?.headers).get('x-uoa-subject-assertion')!
      const payload = JSON.parse(Buffer.from(assertion.split('.')[1]!, 'base64url').toString())
      assert.equal(payload.assurance_ref, `synthetic-${identity!.teamId}`)
      upstreamReads.push(identity!.teamId!)
      return new Response(JSON.stringify({ org: { org_id: 'uoa-org', org_role: 'member',
        teams: [identity!.teamId], team_roles: { [identity!.teamId!]: 'member' } } }),
      { headers: { 'content-type': 'application/json' } })
    }) as PinnedFetch,
  })
  const app = Fastify()
  app.addHook('preHandler', async request => {
    // The credential gate already admitted initialize/tools/list in the live failure.
    request.actorContext = actor
    request.agentCredential = { id: 'credential', organizationId: ORG, userId: USER, projectId: PROJECT, teamId: HOME,
      uoaIdentity: identityFor(HOME), scopes } as never
  })
  registerMcpEndpointRoutes(app, {
    prisma, authorizeUoa, config: { mode: 'local', api: { publicUrl: 'https://nessie.test', mcpAliasOrigins: [] } },
    isProjectAccessibleToActor: async context => { admitted.push(context); return false },
  } as RouteDeps, undefined, undefined, undefined, undefined, {
    apiPublicUrl: 'https://nessie.test', encryptionKeyRing,
    assuranceResolver: createUoaAssuranceResolver(prisma, encryptionKeyRing),
    request: { resolveHost: async () => ['93.184.216.34'], fetchImpl: async (url, init) => {
      if (url.pathname.endsWith('/renew')) {
        return Response.json({ org: { org_id: 'uoa-org', org_role: 'member', teams: [grantRow.teamId],
          team_roles: { [grantRow.teamId]: 'member' } },
          idle_expires_at: grantRow.expiresAt.toISOString(), expires_at: grantRow.expiresAt.toISOString() })
      }
      assert.ok(init)
      assert.equal(init.method, 'PUT')
      assert.equal(url.pathname, `/org/organisations/uoa-org/teams/${grantRow.teamId}/avatar`)
      assert.equal(url.searchParams.get('config_url'), 'https://nessie.test/uoa/config.jwt')
      const jwt = new Headers(init.headers).get('x-uoa-subject-assertion')!
      const [header, claims, signature] = jwt.split('.') as [string, string, string]
      assert.deepEqual(JSON.parse(Buffer.from(header, 'base64url').toString()), { alg: 'RS256', kid: 'test-key', typ: 'JWT' })
      assert.ok(verify('RSA-SHA256', Buffer.from(`${header}.${claims}`), createPublicKey(privateKey), Buffer.from(signature, 'base64url')))
      const proof = JSON.parse(Buffer.from(claims, 'base64url').toString())
      assert.equal(proof.aud, url.origin + url.pathname)
      assert.equal(proof.iss, 'nessie.test')
      assert.equal(proof.source_domain, 'nessie.test')
      assert.equal(proof.sub, 'caller')
      assert.equal(proof.tv, 7)
      assert.equal(proof.agent_grant, 'avatar-grant-handle')
      assert.equal(proof.assurance_ref, undefined)
      assert.equal(proof.scopes, undefined)
      assert.equal(proof.exp - proof.iat, 60)
      assert.deepEqual(proof.active, { orgId: 'uoa-org', teamId: grantRow.teamId })
      avatarProofs.push(proof)
      const file = (init.body as FormData).get('file') as File
      assert.equal(file.type, 'image/png')
      assert.deepEqual(Buffer.from(await file.arrayBuffer()), image)
      const status = avatarStatuses.shift() ?? 200
      if (status !== 200) return Response.json({ error: 'generic upstream failure' }, { status, headers: { 'retry-after': '17' } })
      return Response.json({ ok: true, avatar: { source: 'uploaded', content_type: file.type,
        size_bytes: image.length, updated_at: '2026-12-02T14:00:00.000Z' } })
    } },
  })
  // MCP owns the raw response lifecycle; exercise real sockets instead of
  // injection sockets that do not implement Node's graceful-close methods.
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  const rpc = async (method: string, params: Record<string, unknown> = {}, id = 2, path = '/mcp') => {
    const response = await fetch(`${origin}${path}`, {
      method: 'POST',
      headers: {
        accept: 'application/json, text/event-stream', 'content-type': 'application/json',
        'mcp-protocol-version': '2025-06-18', connection: 'close',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      signal: AbortSignal.timeout(10_000),
    })
    const body = await response.text()
    assert.equal(response.status, 200, body)
    const data = body.split('\n').find(line => line.startsWith('data: '))
    assert.ok(data, body)
    return JSON.parse(data.slice(6)).result
  }
  const call = async (teamId?: string) => {
    const result = await rpc('tools/call', {
      name: 'nessie_board_list', arguments: { projectId: PROJECT, ...(teamId ? { teamId } : {}) },
    }, 1)
    return JSON.parse(result.content[0].text) as { code?: string; error?: string }
  }
  const sectionTools = async (arguments_: { section: string } | { tools: string[] }) => {
    const result = await rpc('tools/call', { name: 'nessie_tool_section_get', arguments: arguments_ })
    assert.equal(result.isError, false)
    return JSON.parse(result.content[0].text).tools as {
      name: string; title: string; effect: string; description: string; inputSchema: Record<string, unknown>
    }[]
  }
  return { app, call, rpc, sectionTools, custodyReads, upstreamReads, admitted, catalogReads,
    protectedLaunchAccess, unavailableTeams, deniedDevTeams,
    avatarProofs, avatarStatuses, contentBase64: image.toString('base64'),
    clearAvatarPermission: () => { grantRow.teamAvatarUpload = false },
    setScopes: (value: AgentAccessScope[]) => { scopes = value },
    setCustody: (value: typeof custody) => { custody = value } }
}

test('the read runner admits Builds only with current selected-team Dev access and an explicit read scope', async t => {
  const f = await fixture(true)
  t.after(() => f.app.close())
  const list = 'nessie_dev_builds_list', get = 'nessie_dev_build_get'
  const run = async (name: string, args: Record<string, unknown>) => {
    const result = await f.rpc('tools/call', { name: 'nessie_tool_run_read',
      arguments: { name, teamId: OTHER, arguments: args } })
    return JSON.parse(result.content[0].text)
  }
  const buildId = 'job_' + 'a'.repeat(32)
  for (const [name, args] of [[list, { limit: 1 }], [get, { buildId }]] as const) {
    f.setScopes([])
    assert.equal((await run(name, args)).scope, 'coding_sessions_read')
    f.setScopes(['coding_sessions_execute'])
    assert.equal((await run(name, args)).scope, 'coding_sessions_read')
    f.setScopes(['coding_sessions_read'])
    f.deniedDevTeams.add(OTHER)
    assert.equal((await run(name, args)).code, 'TEAM_SECTION_DENIED')
    f.deniedDevTeams.clear()
    assert.equal((await run(name, { ...args, confirmed: true })).code, 'MCP_TOOL_INPUT_INVALID')
  }
  assert.equal((await run('nessie_dev_build_stop', { buildId })).code, 'MCP_TOOL_NOT_FOUND')
  for (const args of [{ limit: 0 }, { cursor: '0.0' }, { workerId: 'Studio Mac' }]) {
    assert.equal((await run(list, args)).code, 'MCP_TOOL_INPUT_INVALID')
  }
  assert.equal((await run(get, { buildId: 'invalid' })).code, 'MCP_TOOL_INPUT_INVALID')
  // Exercise the real reader without provisioning any controller or credentials.
  const report = await run(list, {})
  assert.equal(report.status, 'unconfigured')
  assert.deepEqual(report.jobs, [])
  assert.equal((await run(get, { buildId })).error, 'Build unavailable.')
  f.setCustody('revoked')
  assert.equal((await run(list, {})).code, 'AGENT_TEAM_REVOKED')
  assert.ok(f.upstreamReads.every(team => team === identityFor(OTHER).teamId))
})

test('the MCP write runner uploads once with exact consent and signs a fresh proof on retry', async t => {
  const f = await fixture(true, true)
  t.after(() => f.app.close())
  const name = 'nessie_team_avatar_upload'
  assert.deepEqual((await f.sectionTools({ section: 'team' })).map(tool => [tool.name, tool.effect]), [[name, 'write']])
  const run = async (teamId = HOME, runner = 'write', contentBase64 = f.contentBase64) => {
    const result = await f.rpc('tools/call', {
      name: `nessie_tool_run_${runner}`, arguments: { name, teamId, arguments: { contentBase64 } },
    })
    return JSON.parse(result.content[0].text)
  }
  assert.equal((await run(HOME, 'read')).code, 'MCP_TOOL_EFFECT_MISMATCH')
  assert.equal((await run(HOME, 'delete')).code, 'MCP_TOOL_EFFECT_MISMATCH')
  assert.equal((await run(OTHER)).code, 'TEAM_AVATAR_CONSENT_REQUIRED')
  assert.equal((await run(HOME, 'write', ` ${f.contentBase64}`)).code, 'TEAM_AVATAR_IMAGE_INVALID')
  assert.equal((await run(HOME, 'write', 'https://example.com/image.png')).code, 'TEAM_AVATAR_IMAGE_INVALID')
  assert.equal((await run(HOME, 'write', Buffer.from('<svg />').toString('base64'))).code, 'TEAM_AVATAR_IMAGE_INVALID')
  const overLimit = Buffer.alloc(1024 * 1024 + 1)
  Buffer.from(f.contentBase64, 'base64').copy(overLimit)
  assert.equal((await run(HOME, 'write', overLimit.toString('base64'))).code, 'TEAM_AVATAR_IMAGE_INVALID')
  assert.equal(f.avatarProofs.length, 0)

  f.avatarStatuses.push(403, 429, 503, 200, 401)
  assert.equal((await run()).code, 'TEAM_AVATAR_ACCESS_DENIED')
  const limited = await run()
  assert.equal(limited.code, 'TEAM_AVATAR_RATE_LIMITED')
  assert.equal(limited.retryAfterSeconds, 17)
  assert.equal((await run()).code, 'TEAM_AVATAR_UNAVAILABLE')
  assert.equal(f.avatarProofs.length, 3, 'no automatic replay of a write')
  assert.deepEqual(await run(), { contentType: 'image/png', sizeBytes: Buffer.from(f.contentBase64, 'base64').length,
    updatedAt: '2026-12-02T14:00:00.000Z' })
  assert.equal((await run()).code, 'TEAM_AVATAR_CONSENT_REQUIRED')
  assert.ok(f.avatarProofs.every(proof => typeof proof.jti === 'string' && proof.jti.length))
  assert.equal(new Set(f.avatarProofs.map(proof => proof.jti)).size, 5)

  f.clearAvatarPermission()
  assert.equal((await run()).code, 'TEAM_AVATAR_CONSENT_REQUIRED')
  assert.equal(f.avatarProofs.length, 5)
})

test('only the browser approval for this request and team can stage avatar consent', async t => {
  const app = Fastify()
  t.after(() => app.close())
  const sourceDomain = process.env.UOA_DOMAIN ?? 'nessie.test'
  process.env.UOA_DOMAIN = 'api.nessie.works'
  t.after(() => { process.env.UOA_DOMAIN = sourceDomain })
  const path = '/api/v1/integrations/mcp/agent-access/authorization'
  const requestId = PROJECT
  let teamId = HOME
  let writes: Record<string, unknown>[] = []
  const prisma = {
    scopedSetting: { findMany: async () => [] },
    agentAuthorizationRequest: {
      findFirst: async () => ({ id: requestId, approvedByUserId: null, status: 'pending',
        clientName: 'Browser fixture', redirectUri: 'https://program.test/callback',
        resource: null, expiresAt: new Date(Date.now() + 60_000), requestedScopes: ['boards_read'] }),
      findUnique: async () => ({ redirectUri: 'https://program.test/callback', oauthState: 'state' }),
      updateMany: async ({ data }: { data: Record<string, unknown> }) => { writes.push(data); return { count: 1 } },
    },
    $transaction: async (work: (tx: unknown) => Promise<unknown>): Promise<unknown> => work(prisma),
  }
  registerMcpAgentConsentRoutes(app, {
    config: { mode: 'local', api: { publicUrl: 'https://api.nessie.works' } },
    authSecret: 'synthetic-consent-fixture-secret',
    prisma,
    requireActorContext: () => ({
      tenant: { organizationId: ORG, projectId: PROJECT, teamId },
      actor: { actorId: USER, actorType: 'user', roles: ['member'] },
      actionContext: { requestId, uoaIdentity: identityFor(teamId) },
    }),
  } as unknown as RouteDeps)
  const get = await app.inject({ method: 'GET', url: `${path}?request=${requestId}` })
  assert.equal(get.statusCode, 200, get.body)
  assert.equal(get.headers['cache-control'], 'private, no-store')
  const offer = get.json().data.teamAvatarConsent
  assert.equal(offer.teamId, HOME)
  const decide = (payload: Record<string, unknown>) => app.inject({
    method: 'POST', url: `${path}/decide`,
    payload: { requestId, approve: true, scopes: ['boards_read'], ...payload },
  })
  assert.equal((await decide({ teamAvatarConsent: 'f'.repeat(64) })).statusCode, 409)
  assert.equal((await decide({ teamAvatarConsent: offer.proof, allTeams: true })).statusCode, 409)
  teamId = OTHER
  assert.equal((await decide({ teamAvatarConsent: offer.proof })).statusCode, 409)
  assert.deepEqual(writes, [])
  teamId = HOME
  assert.equal((await decide({})).statusCode, 200)
  assert.equal(writes[0]?.teamAvatarUpload, undefined)
  writes = []
  const approval = await decide({ teamAvatarConsent: offer.proof })
  assert.equal(approval.statusCode, 200, approval.body)
  assert.equal(writes[0]?.teamAvatarUpload, true)
  assert.deepEqual(writes[0]?.approvedUoaIdentity, identityFor(HOME))
})

test('team discovery lists verified teams during a partial outage and recovers on the same connection', async t => {
  const f = await fixture(true)
  t.after(() => f.app.close())
  const list = () => f.rpc('tools/call', { name: 'nessie_team_list', arguments: {} })
  const home = { id: identityFor(HOME).teamId!, name: 'Home', home: true }
  const other = { id: identityFor(OTHER).teamId!, name: 'Other', home: false }
  f.unavailableTeams.add(home.id)
  const partial = await list()
  assert.equal(partial.isError, false)
  assert.deepEqual(JSON.parse(partial.content[0].text).teams, [other])
  f.unavailableTeams.add(other.id)
  assert.equal((await list()).isError, true)
  f.unavailableTeams.clear()
  const recovered = await list()
  assert.deepEqual(JSON.parse(recovered.content[0].text).teams, [home, other])
})

test('MCP tool admission uses instance custody and recovers without reconnecting while revocation stays denied', async t => {
  const f = await fixture()
  t.after(() => f.app.close())
  f.setCustody('unavailable')
  assert.equal((await f.call()).code, 'UOA_AUTHORIZATION_UNAVAILABLE')
  assert.equal(f.admitted.length, 0)
  assert.equal(f.upstreamReads.length, 0)

  f.setCustody('available')
  assert.equal((await f.call()).error, 'Project not found, or not one this account can reach.')
  assert.equal(f.admitted.length, 1, 'The recovered request reaches the ordinary project access check')
  assert.deepEqual(f.admitted[0]!.actor.roles, ['member'], 'The live role replaces the credential-era owner role')
  assert.deepEqual(f.admitted[0]!.actionContext.uoaIdentity, identityFor(HOME))
  assert.deepEqual(f.upstreamReads, [identityFor(HOME).teamId])

  f.setCustody('revoked')
  assert.equal((await f.call()).code, 'AGENT_TEAM_REVOKED')
  assert.equal(f.admitted.length, 1)
  assert.equal(f.upstreamReads.length, 1, 'Revoked custody cannot use the earlier successful admission')
  assert.equal(f.custodyReads.length, 3)
})

test('production MCP endpoint registers actual finite T3 gateway and rechecks scope and selected team', async t => {
  const f = await fixture(true)
  t.after(() => f.app.close())
  const tools = await f.sectionTools({ section: 'coding-sessions' })
  const names = tools.filter(tool => tool.name.startsWith('nessie_t3_session_rpc_')).map(tool => tool.name)
  assert.deepEqual(names.sort(), [
    'getArchivedShellSnapshot', 'getOlderSettledThreads', 'getThreadFamily', 'getThreadProjection',
    'getThreadTitles', 'searchThread', 'launchThread',
  ].map(method => `nessie_t3_session_rpc_orchestration_${method}`).sort())
  const name = 'nessie_t3_session_rpc_orchestration_getThreadTitles'
  const schema = () => f.rpc('tools/call', { name: 'nessie_coding_session_schema_get',
    arguments: { teamId: OTHER, toolName: name.slice('nessie_'.length) } })
  assert.match(JSON.stringify(await schema()), /coding_sessions_read/)
  f.setScopes(['coding_sessions_read'])
  const projected = await schema()
  assert.notEqual(projected.isError, true)
  assert.match(JSON.stringify(projected), /getThreadTitles/,
    'per-team context carries the same actual gateway as server registration')
  const read = () => f.rpc('tools/call', { name, arguments: { teamId: OTHER, arguments: {
    executorId: PROJECT, environmentId: 'environment:原本', input: { threadIds: ['thread:český'] },
  } } })
  const reply = await read()
  assert.equal(reply.isError, true, 'no fabricated human/source/runtime producer makes this succeed')
  assert.match(JSON.stringify(reply), /CODING_SESSION_READ_UNAVAILABLE/)
  f.setScopes([])
  assert.match(JSON.stringify(await schema()), /coding_sessions_read/)
  assert.match(JSON.stringify(await read()), /coding_sessions_read/)
  f.setScopes(['coding_sessions_execute'])
  assert.match(JSON.stringify(await schema()), /coding_sessions_read/, 'execute cannot grant read')
  assert.match(JSON.stringify(await read()), /coding_sessions_read/)
  f.setScopes(['coding_sessions_read'])
  f.setCustody('revoked')
  assert.match(JSON.stringify(await schema()), /AGENT_TEAM_REVOKED/)
  assert.match(JSON.stringify(await read()), /AGENT_TEAM_REVOKED/)
  assert.ok(f.upstreamReads.every(team => team === identityFor(OTHER).teamId))
})

test('production MCP launch uses execute scope and retains same-command uncertainty on retry', async t => {
  const f = await fixture(true)
  t.after(() => f.app.close())
  const name = 'nessie_t3_session_rpc_orchestration_launchThread'
  const tools = await f.sectionTools({ tools: [name] })
  assert.equal(tools[0]?.effect, 'write')
  const schema = () => f.rpc('tools/call', { name: 'nessie_coding_session_schema_get',
    arguments: { teamId: OTHER, toolName: name.slice('nessie_'.length) } })
  const commandId = 'command:spustit/原文'
  const args = { executorId: PROJECT, environmentId: 'prostředí/原文', commandId, input: {
    commandId, projectId: 'project:原文', threadId: 'thread:原文', title: 'Původní vlákno',
    modelSelection: { instanceId: 'codex', model: 'fixture-model' }, runtimeMode: 'full-access',
    interactionMode: 'default', workspaceStrategy: { type: 'root' },
  } }
  const launch = (input: Record<string, unknown> = args) =>
    f.rpc('tools/call', { name, arguments: { teamId: OTHER, arguments: input } })
  f.setScopes(['coding_sessions_read'])
  assert.match(JSON.stringify(await schema()), /coding_sessions_execute/)
  assert.match(JSON.stringify(await launch()), /coding_sessions_execute/)
  f.setScopes(['coding_sessions_execute'])
  const contract = await schema()
  assert.notEqual(contract.isError, true)
  assert.match(JSON.stringify(contract), /durable-command-or-delivery/)
  assert.match(JSON.stringify(contract), /workspaceStrategy/)
  for (const injected of [{ retry: false }, { disposition: 'unrecorded' },
    { correlationId: 'replacement' }, { readerId: HOME }, { runtimeGeneration: 'caller-route' }]) {
    const rejected = await launch({ ...args, ...injected })
    assert.equal(rejected.isError, true)
    assert.match(JSON.stringify(rejected), /CODING_SESSION_INPUT_REJECTED/,
      'only canonical persisted disposition can select first dispatch or reconciliation')
  }
  const first = await launch()
  const second = await launch()
  assert.equal(first.isError, true, 'actual gateway has no successful human/native authority fixture')
  const outcome = JSON.parse(first.content[0].text)
  assert.equal(outcome.error, 'CODING_SESSION_EXECUTION_UNAVAILABLE')
  assert.equal(outcome.outcome, 'unknown')
  assert.equal(outcome.commandId, commandId)
  assert.equal(outcome.retry, 'reconcile_same_command')
  assert.match(outcome.correlationId, /^t3-tool-launch:[0-9a-f]{64}$/u)
  assert.deepEqual(JSON.parse(second.content[0].text), outcome)
  assert.deepEqual(f.protectedLaunchAccess, [], 'fresh authority precedes recorded-attempt inspection and runtime')
  f.setScopes([])
  assert.match(JSON.stringify(await launch()), /coding_sessions_execute/)
  f.setScopes(['coding_sessions_execute'])
  f.setCustody('revoked')
  assert.match(JSON.stringify(await launch()), /AGENT_TEAM_REVOKED/)
  assert.ok(f.upstreamReads.every(team => team === identityFor(OTHER).teamId))
})

test('production MCP catalog registration uses real read service and current scope/team admission', async t => {
  const f = await fixture(true)
  t.after(() => f.app.close())
  const tools = (await f.sectionTools({ section: 'coding-sessions' })).filter(tool => tool.name.startsWith('nessie_t3_catalog_'))
  assert.deepEqual(tools.map(tool => tool.name).sort(), T3_CATALOG_TOOL_OPERATIONS.map(op => `nessie_${op.name}`).sort())
  assert.ok(tools.every(tool => tool.effect === 'read'))
  const read = () => f.rpc('tools/call', { name: 'nessie_t3_catalog_http_orchestration_shellSnapshot',
    arguments: { teamId: OTHER, query: { executorId: PROJECT, environmentId: 'prostředí/原文' } } })
  for (const scope of [[], ['coding_sessions_execute']] as AgentAccessScope[][]) {
    f.setScopes(scope)
    assert.match(JSON.stringify(await read()), /coding_sessions_read/)
    assert.equal(f.catalogReads.length, 0)
  }
  f.setScopes(['coding_sessions_read'])
  assert.match(JSON.stringify(await read()), /denied/, 'actual producer refuses an absent source')
  assert.deepEqual(f.catalogReads, [{ where: { executorId_environmentId: {
    executorId: PROJECT, environmentId: 'prostředí/原文',
  } }, select: { routeKey: true } }])
  for (const operation of T3_CATALOG_TOOL_OPERATIONS.slice(1)) {
    const query = { executorId: PROJECT, environmentId: 'prostředí/原文',
      ...(operation.method === 'orchestration.getThreadFamily' ? { threadId: 'rodina/原文' } : {}),
      ...(operation.method === 'orchestration.getOlderSettledThreads' ? { cursor: 'unchanged-cursor' } : {}) }
    const result = await f.rpc('tools/call', { name: `nessie_${operation.name}`, arguments: { teamId: OTHER, query } })
    assert.equal(result.isError, true)
    assert.match(JSON.stringify(result), /denied|stale/)
  }
  f.setScopes([])
  assert.match(JSON.stringify(await read()), /coding_sessions_read/)
  f.setScopes(['coding_sessions_read'])
  f.setCustody('revoked')
  assert.match(JSON.stringify(await read()), /AGENT_TEAM_REVOKED/)
  assert.equal(f.catalogReads.length, 3)
  assert.ok(f.upstreamReads.every(team => team === identityFor(OTHER).teamId))
})

test('a multi-team MCP call resolves the selected team proof instead of borrowing the home team proof', async t => {
  const f = await fixture(true)
  t.after(() => f.app.close())
  assert.equal((await f.call(OTHER)).error, 'Project not found, or not one this account can reach.')
  assert.deepEqual(f.custodyReads, [identityFor(OTHER).assuranceCredentialId])
  assert.deepEqual(f.upstreamReads, [identityFor(OTHER).teamId])
  assert.equal(f.admitted[0]!.tenant.teamId, OTHER)
  assert.deepEqual(f.admitted[0]!.actionContext.uoaIdentity, identityFor(OTHER))
})

test('the HTTP endpoint lists discovery and runner tools and returns selected schemas without entering a team', async t => {
  const f = await fixture(true)
  t.after(() => f.app.close())
  const { tools } = await f.rpc('tools/list')
  assert.deepEqual(tools.map((tool: { name: string }) => tool.name), [
    'nessie_team_target', 'nessie_team_list', 'nessie_tool_section_list', 'nessie_tool_section_get',
    'nessie_skill_get', 'nessie_tool_run_read', 'nessie_tool_run_write', 'nessie_tool_run_delete',
  ])
  const titles = [...nessieMcpTools(), ...tools].map(tool => tool.title)
  assert.ok(titles.every(title => /^[A-Z][^_]{2,59}$/.test(title)))
  assert.equal(new Set(titles).size, titles.length)
  for (const tool of tools.slice(0, 6)) {
    assert.match(tool.name, /_(list|get|read|target)$/)
    assert.equal(tool.annotations.readOnlyHint, true)
  }
  assert.equal(tools[6].annotations.readOnlyHint, false)
  assert.equal(tools[6].annotations.destructiveHint, false)
  assert.equal(tools[6].annotations.openWorldHint, true)
  assert.equal(tools[7].annotations.destructiveHint, true)

  const call = (name: string, args: Record<string, unknown>) =>
    f.rpc('tools/call', { name, arguments: args })
  const result = await call('nessie_tool_section_list', {})
  const { sections } = JSON.parse(result.content[0].text) as {
    sections: { id: string; title: string; when: string; missingScopes: string[]; tools?: unknown }[]
  }
  assert.deepEqual(sections.map(section => section.id), [
    'projects', 'code-reviews', 'documents', 'spreadsheets', 'approvals', 'agents', 'calendar', 'builds', 'coding-sessions',
    'finance-cash', 'finance-billing', 'finance-payables', 'finance-ledger', 'finance-reports',
    'website', 'mail', 'channels-inbox',
    'clients-inbox', 'clients-outbox', 'clients-signatures', 'clients-contacts', 'clients-crm',
    'clients-imports', 'clients-followups', 'clients-outreach', 'clients-newsletters', 'clients-forms',
    'clients-channels', 'clients-phone', 'team',
  ])
  assert.ok(sections.every(section => section.title && section.when && section.tools === undefined))
  assert.deepEqual(sections[0]!.missingScopes, ['boards_write', 'documents_read'], 'the credential holds boards_read')
  const builds = await f.sectionTools({ section: 'builds' })
  assert.deepEqual(builds.map(tool => [tool.name, tool.effect]), [
    ['nessie_dev_builds_list', 'read'], ['nessie_dev_build_get', 'read'],
  ])
  assert.deepEqual(sections.find(section => section.id === 'builds')?.missingScopes, ['coding_sessions_read'])
  const reports = await f.sectionTools({ tools: ['nessie_finance_report_export', 'nessie_finance_report_get'] })
  assert.deepEqual(reports.map(({ name, effect }) => [name, effect]), [
    ['nessie_finance_report_export', 'write'], ['nessie_finance_report_get', 'read'],
  ])
  const projects = await f.sectionTools({ section: 'projects' })
  assert.ok(projects.every(tool => !('inputSchema' in tool)), 'a section answer carries no schemas')
  const named = await f.sectionTools({ tools: ['nessie_board_list', 'nessie_label_write'] })
  assert.deepEqual(named.map(({ name, title, effect }) => ({ name, title, effect })),
    ['nessie_board_list', 'nessie_label_write'].map(name => projects.find(tool => tool.name === name)))
  const listed = await call('nessie_tool_section_list', { section: 'projects' })
  assert.deepEqual(JSON.parse(listed.content[0].text).tools, projects)
  const validator = new AjvJsonSchemaValidator()
  const boardList = named[0]!
  assert.equal(boardList.effect, 'read')
  assert.ok(boardList.description)
  const validate = validator.getValidator(boardList.inputSchema)
  assert.equal(validate({ projectId: PROJECT, teamId: OTHER }).valid, true)
  assert.equal(validate({ projectId: PROJECT }).valid, true)
  assert.equal(validate({ projectId: 'plain text', teamId: OTHER }).valid, false)
  for (const [args, code] of [
    [{}, 'MCP_TOOL_SELECTION_REQUIRED'],
    [{ section: 'projects', tools: ['nessie_project_list'] }, 'MCP_TOOL_SELECTION_REQUIRED'],
    [{ section: 'tables' }, 'MCP_TOOL_SECTION_NOT_FOUND'],
    [{ tools: ['nessie_missing'] }, 'MCP_TOOL_NOT_FOUND'],
  ] as const) {
    const refusal = await call('nessie_tool_section_get', args)
    assert.equal(refusal.isError, true)
    assert.equal(JSON.parse(refusal.content[0].text).code, code)
  }
  assert.deepEqual(f.custodyReads, [], 'catalogue discovery never reads selected-team data')

  const direct = await call('nessie_board_list', { teamId: OTHER, projectId: PROJECT })
  const ran = await call('nessie_tool_run_read', {
    name: 'nessie_board_list', teamId: OTHER, arguments: { projectId: PROJECT },
  })
  assert.deepEqual(ran, direct)
  assert.equal(JSON.parse(direct.content[0].text).error, 'Project not found, or not one this account can reach.')
  assert.deepEqual(f.admitted.map(context => context.tenant.teamId), [OTHER, OTHER])
})

test('a target URL binds direct calls and runners to the selected team', async t => {
  const f = await fixture(true)
  t.after(() => f.app.close())
  const target = await f.rpc('tools/call', { name: 'nessie_team_target', arguments: { teamId: OTHER } })
  const { path } = JSON.parse(target.content[0].text)
  assert.equal(path, `/mcp/teams/${OTHER}`)
  const call = (args: Record<string, unknown>) => f.rpc('tools/call', { name: 'nessie_board_list', arguments: args }, 2, path)
  await call({ projectId: PROJECT })
  assert.equal(f.admitted.at(-1)?.tenant.teamId, OTHER)
  const count = f.admitted.length
  await call({ projectId: PROJECT, teamId: HOME })
  assert.equal(f.admitted.length, count)
  f.setCustody('revoked')
  assert.match(JSON.stringify(await call({ projectId: PROJECT })), /AGENT_TEAM_REVOKED/)
})
