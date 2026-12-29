import assert from 'node:assert/strict'
import test from 'node:test'
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv'
import Fastify from 'fastify'
import { T3_CATALOG_TOOL_OPERATIONS } from '@nessie/schemas/t3-session/catalog'
import { nessieMcpTools } from '../src/mcp/server.js'
import { registerMcpAgentConsentRoutes } from '../src/routes/mcp-agent-consent.js'
import type { RouteDeps } from '../src/routes/types.js'
import type { AgentAccessScope } from '@prisma/client'
import { fixture, ORG, USER, HOME, OTHER, PROJECT, identityFor } from './mcp-team-admission-fixture.js'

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
  const tools = (await f.sectionTools({ section: 'coding-sessions' }))
    .filter(tool => tool.name.startsWith('nessie_t3_catalog_'))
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
    'projects', 'code-reviews', 'documents', 'spreadsheets', 'approvals', 'agents', 'calendar',
    'dev-work', 'computers', 'builds', 'coding-sessions',
    'finance-cash', 'finance-billing', 'finance-payables', 'finance-ledger', 'finance-reports',
    'website', 'mail', 'channels-inbox',
    'clients-inbox', 'clients-outbox', 'clients-signatures', 'clients-contacts', 'clients-crm',
    'clients-imports', 'clients-followups', 'clients-outreach', 'clients-newsletters', 'clients-forms',
    'clients-channels', 'clients-phone', 'team',
  ])
  assert.ok(sections.every(section => section.title && section.when && section.tools === undefined))
  assert.deepEqual(sections[0]!.missingScopes, ['boards_write', 'documents_read'], 'the credential holds boards_read')
  for (const section of ['dev-work', 'computers']) {
    const tools = await f.sectionTools({ section })
    assert.ok(tools.some(tool => tool.effect === 'read'))
    assert.ok(tools.some(tool => tool.effect === 'write'))
    assert.ok(tools.every(tool => !('inputSchema' in tool)))
  }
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
