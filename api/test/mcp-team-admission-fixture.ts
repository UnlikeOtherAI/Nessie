import assert from 'node:assert/strict'
import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto'
import Fastify from 'fastify'
import type { AgentAccessScope, PrismaClient } from '@prisma/client'
import { createUoaAssuranceResolver, encryptWithKeyRing, toEncryptionKeyRing,
  UoaAssuranceUnavailableError, UoaOrgRequestRejectedError, type PinnedFetch } from '@nessie/runtime'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'

import { registerMcpEndpointRoutes } from '../src/routes/mcp-endpoint.js'
import type { RouteDeps } from '../src/routes/types.js'
import { authorizeUoaRequest } from '../src/services/uoa-request-authorization.js'

export const ORG = '71000000-0000-4000-8000-000000000001'
export const PROJECT = '71000000-0000-4000-8000-000000000002'
export const HOME = '71000000-0000-4000-8000-000000000003'
export const OTHER = '71000000-0000-4000-8000-000000000004'
export const USER = '71000000-0000-4000-8000-000000000005'
export const identityFor = (teamId: string): UoaSessionIdentity => ({ subject: 'caller', organizationId: 'uoa-org',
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

export const fixture = async (multipleTeams = false, avatarGrant = false) => {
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
  const image = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j+DcAAAAASUVORK5CYII=', 'base64')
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
      assert.deepEqual(JSON.parse(Buffer.from(header, 'base64url').toString()),
        { alg: 'RS256', kid: 'test-key', typ: 'JWT' })
      assert.ok(verify('RSA-SHA256', Buffer.from(`${header}.${claims}`), createPublicKey(privateKey),
        Buffer.from(signature, 'base64url')))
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
      if (status !== 200) return Response.json({ error: 'generic upstream failure' },
        { status, headers: { 'retry-after': '17' } })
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
