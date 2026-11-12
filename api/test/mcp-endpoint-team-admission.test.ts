import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import type { AgentAccessScope, PrismaClient } from '@prisma/client'
import { UoaAssuranceUnavailableError, UoaOrgRequestRejectedError, type PinnedFetch } from '@nessie/runtime'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'
import { T3_CATALOG_TOOL_OPERATIONS } from '@nessie/schemas/t3-session/catalog'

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

const fixture = async (multipleTeams = false) => {
  let custody: 'available' | 'unavailable' | 'revoked' = 'available'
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
  const teamRow = (id: string) => ({ id, externalOrgId: 'uoa-org', externalTeamId: identityFor(id).teamId,
    project: { deletedAt: null, organizationId: ORG } })
  const prisma = {
    executorT3Relay: { findUnique: forbiddenLaunchAccess('relay') },
    executorT3ExecutionInspection: { findUnique: forbiddenLaunchAccess('inspection') },
    executorT3Delivery: { findUnique: forbiddenLaunchAccess('delivery') },
    executorT3CommandReceipt: { findUnique: forbiddenLaunchAccess('receipt') },
    executorT3Runtime: { findUnique: forbiddenLaunchAccess('runtime') },
    executorT3Environment: { findUnique: async (query: unknown) => { catalogReads.push(query); return null } },
    agentAccessCredentialTeam: { findMany: async () => multipleTeams
      ? [{ projectId: PROJECT, teamId: OTHER, uoaIdentity: identityFor(OTHER) }] : [] },
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org' }) },
    team: {
      findMany: async () => [{ id: HOME, name: 'Home' }, ...(multipleTeams ? [{ id: OTHER, name: 'Other' }] : [])],
      findUnique: async ({ where }: { where: { id: string } }) => teamRow(where.id),
      findFirst: async ({ where }: { where: { id: string } }) => teamRow(where.id),
    },
    teamMember: { findUnique: async () => null },
    projectMember: { findUnique: async () => null },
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
      if (custody === 'unavailable') throw new UoaAssuranceUnavailableError('custody temporarily unavailable')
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
    request.agentCredential = { id: 'credential', projectId: PROJECT, teamId: HOME,
      uoaIdentity: identityFor(HOME), scopes } as never
  })
  registerMcpEndpointRoutes(app, {
    prisma, authorizeUoa, config: { mode: 'local', api: { publicUrl: 'https://nessie.test' } },
    isProjectAccessibleToActor: async context => { admitted.push(context); return false },
  } as RouteDeps)
  await app.ready()
  const rpc = async (method: string, params: Record<string, unknown> = {}) => {
    const response = await app.inject({ method: 'POST', url: '/mcp',
      headers: { accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
      payload: { jsonrpc: '2.0', id: 2, method, params } })
    assert.equal(response.statusCode, 200, response.body)
    const data = response.body.split('\n').find(line => line.startsWith('data: '))
    assert.ok(data, response.body)
    return JSON.parse(data.slice(6)).result
  }
  const call = async (teamId?: string) => {
    const response = await app.inject({ method: 'POST', url: '/mcp',
      headers: { accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
        name: 'nessie_board_list', arguments: { projectId: PROJECT, ...(teamId ? { teamId } : {}) },
      } },
    })
    assert.equal(response.statusCode, 200)
    const data = response.body.split('\n').find(line => line.startsWith('data: '))
    assert.ok(data, response.body)
    const envelope = JSON.parse(data.slice(6))
    return JSON.parse(envelope.result.content[0].text) as { code?: string; error?: string }
  }
  return { app, call, rpc, custodyReads, upstreamReads, admitted, catalogReads, protectedLaunchAccess,
    setScopes: (value: AgentAccessScope[]) => { scopes = value },
    setCustody: (value: typeof custody) => { custody = value } }
}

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
  const listed = await f.rpc('tools/list') as { tools: Array<{ name: string }> }
  const names = listed.tools.filter(tool => tool.name.startsWith('nessie_t3_session_')).map(tool => tool.name)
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
  const listed = await f.rpc('tools/list') as { tools: Array<{ name: string; annotations?: { readOnlyHint?: boolean } }> }
  assert.equal(listed.tools.find(tool => tool.name === name)?.annotations?.readOnlyHint, false)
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
  const listed = await f.rpc('tools/list') as { tools: Array<{ name: string; annotations?: { readOnlyHint?: boolean } }> }
  const tools = listed.tools.filter(tool => tool.name.startsWith('nessie_t3_catalog_'))
  assert.deepEqual(tools.map(tool => tool.name).sort(), T3_CATALOG_TOOL_OPERATIONS.map(op => `nessie_${op.name}`).sort())
  assert.ok(tools.every(tool => tool.annotations?.readOnlyHint === true))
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
