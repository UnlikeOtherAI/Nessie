import assert from 'node:assert/strict'
import test from 'node:test'

import { McpTimeoutError } from '@nessie/mcp-client'
import { UOA_SUBJECT_FORBIDDEN_CODE, UoaDelegatedIdentityError } from '@nessie/runtime'
import { TICKET_WORK_PURPOSE } from '@nessie/schemas'

import {
  actorContext,
  AGENT,
  answeringDeepCrm,
  ATTRIBUTION,
  CHANNEL,
  COLLEAGUE,
  fakeDeepCrmDb,
  MCP_URL,
  ORG,
  OTHER_TEAM,
  PERSON,
  RECORDS,
  recordingIdentity,
  RUN,
  runOptions,
  SCHEMA,
  signedIn,
  TEAM,
  TASK,
  THREAD,
  UOA_ORG,
  UOA_TEAM,
  type DeepCrmRowSeed,
} from './deepcrm.test-support.js'
import { createConsumedSourceSink } from './execute/disclosure-basis.js'
import { buildMcpToolset, type McpToolset } from './mcp-toolset.js'
import type { DeepCrmToolCaller } from './deepcrm-transport.js'
import {
  createOriginalWorkerClaimRunner, installOriginalAuthorityEnvironment,
} from './original-authority.test-support.js'
import { originalMcpExecutionFixture } from './original-mcp-execution.test-support.js'

const deepCrmDirectoryDeps = {
  resolveHost: async () => ['8.8.8.8'],
  fetchImpl: async (url: URL) => new Response(JSON.stringify(url.pathname.endsWith('/members')
    ? { data: [
      { subject: 'uoa-ondrej', teamId: UOA_TEAM, displayName: 'Ondrej', teamRole: 'member' },
      { subject: 'uoa-jana', teamId: UOA_TEAM, displayName: 'Jana', teamRole: 'member' },
    ] }
    : { id: UOA_TEAM, orgId: UOA_ORG, name: 'Sales' }),
  { status: 200, headers: { 'content-type': 'application/json' } }),
}

const deepCrmRunOptions = (input: Parameters<typeof runOptions>[0]) => runOptions({
  ...input,
  extra: { ...input.extra, directoryDeps: deepCrmDirectoryDeps },
})

/**
 * Wave 2B verification cases 22–24 and 29
 * (docs/plans/2026-09-28-deepcrm-agent-tools/waves-and-verification.md): who a
 * run's DeepCRM tools act for, what a call is signed as, and what the model
 * reads back.
 */

const ROWS: DeepCrmRowSeed[] = [
  { id: '20000000-0000-4000-8000-000000000001', name: 'crm_schema_get', group: SCHEMA, access: 'standard' },
  { id: '20000000-0000-4000-8000-000000000002', name: 'crm_record_get', group: RECORDS, access: 'standard' },
  {
    id: '20000000-0000-4000-8000-000000000003', name: 'crm_record_delete', group: RECORDS, access: 'explicit',
    grantedTo: [AGENT],
  },
]

const complete = (structured: Record<string, unknown>) => ({
  isError: false, content: [{ type: 'text', text: 'summary' }], structuredContent: structured,
  resultType: 'complete' as const,
})

const build = async (input: {
  actor: Parameters<typeof actorContext>[0]
  rows?: DeepCrmRowSeed[]
  identity?: ReturnType<typeof recordingIdentity>['identity'] | null
  callTool?: DeepCrmToolCaller
  agentKind?: 'personal_assistant' | 'shared'
  consumedSources?: ReturnType<typeof createConsumedSourceSink>
}) => {
  const db = fakeDeepCrmDb(input.rows ?? ROWS)
  const identity = input.identity === undefined ? recordingIdentity().identity : input.identity
  const authority = await createDeepCrmAuthority(input.actor)
  const toolset = await authority.run(() => buildMcpToolset(
    db.prisma, ORG, null, actorContext(input.actor), {
      agentId: AGENT, agentKind: input.agentKind ?? 'shared', channelId: CHANNEL,
    }, ATTRIBUTION, {
      deepCrm: deepCrmRunOptions({ identity, ...(input.callTool ? { callTool: input.callTool } : {}) }),
      ...(input.consumedSources ? { consumedSources: input.consumedSources } : {}),
    },
  ))
  return { db, toolset: withDeepCrmDispatch(toolset, authority.run) }
}

const names = (toolset: Awaited<ReturnType<typeof build>>['toolset']) =>
  toolset.entries.map((entry) => entry.exposedName).sort()

const HELD = ['mcp_crm_record_delete', 'mcp_crm_record_get', 'mcp_crm_schema_get', 'mcp_crm_task_cancel',
  'mcp_crm_task_get', 'mcp_crm_task_result']

installOriginalAuthorityEnvironment()

const createDeepCrmAuthority = async (actor: Parameters<typeof actorContext>[0]) => {
  const context = actorContext(actor)
  const originalExecution = originalMcpExecutionFixture({
    actorContext: context, agentId: AGENT, channelId: CHANNEL, runId: RUN, taskId: TASK,
    threadId: THREAD, projectId: '10000000-0000-4000-8000-00000000000c',
  })
  // The issuer describes the current local Team even when the copied run identity
  // is absent, stale, or points elsewhere; DeepCRM must refuse that run itself.
  const sourceIdentity = actor.identity && actor.identity.tokenVersion !== null
    && actor.identity.teamId === UOA_TEAM ? actor.identity : signedIn()
  const sourceContext = { ...context, actionContext: { ...context.actionContext, uoaIdentity: sourceIdentity } }
  const run = await createOriginalWorkerClaimRunner(
    { actorContext: sourceContext, channel: { organizationId: ORG, teamId: TEAM } }, originalExecution,
    (operation, input) => {
      if (operation === 'auth_resolve_directory_subjects') {
        const subjects = input.subjects
        if (!Array.isArray(subjects)) throw new Error('DeepCRM test directory subjects must be declared.')
        return { subjects: subjects.flatMap((subject) => subject === 'uoa-ondrej'
          ? [{ uoaSubject: subject, userId: PERSON }]
          : subject === 'uoa-jana' ? [{ uoaSubject: subject, userId: COLLEAGUE }] : []) }
      }
      if (operation !== 'auth_get_local_directory_profile') return undefined
      if (input.purpose === 'current_team_descriptor') return { name: 'Sales' }
      if (input.purpose !== 'current_team_roster') return undefined
      return { members: [PERSON, COLLEAGUE].map((userId) => ({ userId,
        displayName: userId === PERSON ? 'Ondrej' : 'Jana', teamRole: 'member', organizationRole: 'member', email: null })) }
    },
  )
  return { run }
}

const withDeepCrmDispatch = (
  toolset: McpToolset,
  run: <T>(body: () => Promise<T>) => Promise<T>,
) => ({
  ...toolset,
  dispatch: (...args: Parameters<McpToolset['dispatch']>) =>
    run(() => toolset.dispatch(...args)),
})

test('a person\'s own run, a schedule with its author, a specialist assignment and the PA\'s DM hold DeepCRM', async () => {
  const runs: Array<[string, Parameters<typeof actorContext>[0], 'personal_assistant' | 'shared']> = [
    ['a person\'s message', { actor: 'user' }, 'shared'],
    ['a schedule fire with a captured origin', { actor: 'agent', effectiveUserId: PERSON }, 'shared'],
    ['a specialist assignment copying the requester', { actor: 'agent', effectiveUserId: PERSON }, 'shared'],
    ['the Personal Assistant in its own DM', { actor: 'user', effectiveUserId: PERSON }, 'personal_assistant'],
  ]
  for (const [label, actor, agentKind] of runs) {
    const { toolset } = await build({ actor, agentKind })
    assert.deepEqual(names(toolset), HELD, `${label}: ${toolset.deepCrmRefusal ?? 'no refusal'}`)
    assert.equal(toolset.deepCrm?.personName, 'Ondrej', label)
    assert.equal(toolset.deepCrm?.teamName, 'Sales', label)
    assert.equal(toolset.deepCrmRefusal, null, label)
  }
})

test('a run with no person, a presence answering somebody else, no sign-in or another team holds none, and says why', async () => {
  const withheld: Array<[string, Parameters<typeof actorContext>[0], RegExp]> = [
    ['ticket work', { actor: 'agent', purpose: TICKET_WORK_PURPOSE, identity: signedIn() }, /this run has none/],
    ['a document review', { actor: 'agent', identity: signedIn() }, /started by a ticket, a document change or an event/],
    ['an event fire', { actor: 'agent', identity: signedIn() }, /DeepCRM acts for a person/],
    ['a PA presence answering a colleague', { actor: 'user', actorId: COLLEAGUE, effectiveUserId: PERSON },
      /DeepCRM would act for Ondrej, but Jana asked/],
    ['a session without a token version', { actor: 'user', identity: signedIn({ tokenVersion: null }) },
      /DeepCRM needs Ondrej to be signed in with UnlikeOtherAI/],
    ['an identity for another team', { actor: 'user', identity: signedIn({ teamId: 'uoa-team-support' }) },
      /Ondrej is signed in to another team; DeepCRM here belongs to Sales/],
  ]
  for (const [label, actor, sentence] of withheld) {
    const { toolset } = await build({ actor })
    assert.deepEqual(names(toolset), [], label)
    assert.equal(toolset.deepCrm, null, label)
    assert.match(toolset.deepCrmRefusal ?? '', sentence, label)
  }
})

test('without a DeepCRM caller on this Nessie every DeepCRM row is withheld as not set up', async () => {
  const { toolset } = await build({ actor: { actor: 'user' }, identity: null })
  assert.deepEqual(names(toolset), [])
  assert.equal(toolset.deepCrmRefusal, 'DeepCRM is not set up on this Nessie.')
})

test('exposure is still the grant: an explicit row without a current grant is not offered', async () => {
  const rows = ROWS.map((row) => ({ ...row, grantedTo: [] }))
  const { toolset } = await build({ actor: { actor: 'user' }, rows })
  assert.equal(toolset.entries.some((entry) => entry.originalToolName === 'crm_record_delete'), false)
  assert.equal(toolset.deepCrm?.holdsExplicit, false)
})

test('one DeepCRM team per run: the team the person is signed in to', async () => {
  const rows: DeepCrmRowSeed[] = [
    ...ROWS,
    { id: '20000000-0000-4000-8000-000000000009', name: 'crm_search', access: 'standard', teamId: OTHER_TEAM },
  ]
  const db = fakeDeepCrmDb(rows, { enabledTeams: [TEAM, OTHER_TEAM] })
  const authority = await createDeepCrmAuthority({ actor: 'user' })
  const toolset = await authority.run(() => buildMcpToolset(
    db.prisma, ORG, null, actorContext({ actor: 'user' }), {
      agentId: AGENT, agentKind: 'shared', channelId: CHANNEL,
    }, ATTRIBUTION, { deepCrm: deepCrmRunOptions({ identity: recordingIdentity().identity }) },
  ))
  assert.equal(toolset.entries.some((entry) => entry.originalToolName === 'crm_search'), false)
  assert.equal(toolset.deepCrm?.teamName, 'Sales')
})

test('a complete answer is DeepCRM\'s structured content, and the call is signed for the person with the agent\'s provenance', async () => {
  const signer = recordingIdentity()
  const deepCrm = answeringDeepCrm(complete({ record: { id: 'rec_1', visibility: 'team' } }))
  const { toolset, db } = await build({ actor: { actor: 'user' }, identity: signer.identity, callTool: deepCrm.callTool })
  const result = await toolset.dispatch('mcp_crm_record_get', { id: 'rec_1', ignored: undefined }, 'call-7')
  assert.equal(result.success, true)
  assert.deepEqual(JSON.parse(result.output), { record: { id: 'rec_1', visibility: 'team' } })
  assert.equal(signer.calls.length, 1)
  assert.deepEqual(signer.calls[0], {
    kind: 'tool',
    call: {
      identity: { subject: 'uoa-ondrej', tokenVersion: 3 },
      team: { externalOrgId: UOA_ORG, externalTeamId: UOA_TEAM },
      audience: MCP_URL,
      tool: 'crm_record_get',
      args: { id: 'rec_1' },
      requestId: 'req-1:call-7',
      provenance: { agentId: AGENT, runId: RUN, toolCallId: 'call-7' },
    },
  })
  const [sent] = deepCrm.calls
  assert.equal(sent?.toolName, 'crm_record_get')
  assert.deepEqual(sent?.args, { id: 'rec_1' })
  assert.equal(sent?.timeoutMs, 20_000)
  assert.deepEqual(sent?.transport, {
    transport: 'http', url: MCP_URL, statelessMcp: true,
    headers: {
      Authorization: 'Bearer dck_test_key_000000000000000000000000',
      'X-UOA-Delegation': 'delegation', 'X-Nessie-Context': 'context:crm_record_get',
    },
  })
  assert.equal(db.usage, 1, 'one operational usage row per call')
})

test('a missing tool-call id is refused before anything is signed or sent', async () => {
  const signer = recordingIdentity()
  const deepCrm = answeringDeepCrm(complete({}))
  const { toolset } = await build({ actor: { actor: 'user' }, identity: signer.identity, callTool: deepCrm.callTool })
  const result = await toolset.dispatch('mcp_crm_record_get', { id: 'rec_1' })
  assert.equal(result.success, false)
  assert.match(result.output, /DEEP_CRM_TOOL_CALL_ID_REQUIRED/)
  assert.equal(signer.calls.length, 0)
  assert.equal(deepCrm.calls.length, 0)
})

test('an error answer is DeepCRM\'s structured error verbatim; POLICY_DENIED gains who can do it', async () => {
  const denied = {
    isError: true, content: [{ type: 'text', text: 'POLICY_DENIED: Denied' }],
    structuredContent: { code: 'POLICY_DENIED', message: 'Denied', next: 'fatal' },
  }
  const deepCrm = answeringDeepCrm(denied)
  const { toolset } = await build({ actor: { actor: 'user' }, callTool: deepCrm.callTool })
  const result = await toolset.dispatch('mcp_crm_record_delete', { id: 'rec_1' }, 'call-1')
  assert.equal(result.success, false)
  const [error, line] = result.output.split('\n')
  assert.deepEqual(JSON.parse(error!), { code: 'POLICY_DENIED', message: 'Denied', next: 'fatal' })
  assert.equal(line, 'Ondrej may not do this in DeepCRM; a team admin or owner can.')

  const invalid = answeringDeepCrm({ ...denied, structuredContent: { code: 'VALIDATION_FAILED', message: 'x',
    next: 'fix_input' } })
  const other = await build({ actor: { actor: 'user' }, callTool: invalid.callTool })
  const output = (await other.toolset.dispatch('mcp_crm_record_get', {}, 'call-2')).output
  assert.deepEqual(JSON.parse(output), { code: 'VALIDATION_FAILED', message: 'x', next: 'fix_input' })
})

test('a transport failure says DeepCRM did not answer; a UOA refusal of the person says to sign in again', async () => {
  const timeout = answeringDeepCrm(() => Promise.reject(new McpTimeoutError('tools/call timed out', 20_000)))
  const slow = await build({ actor: { actor: 'user' }, callTool: timeout.callTool })
  const unanswered = await slow.toolset.dispatch('mcp_crm_record_get', {}, 'call-1')
  assert.equal(unanswered.success, false)
  assert.equal(unanswered.output, 'DeepCRM did not answer (it timed out). Say so; retry once if it matters.')

  const refused = recordingIdentity({
    refuse: new UoaDelegatedIdentityError('UOA_TOKEN_EXCHANGE_FAILED', 'UOA refused the subject', {
      kind: 'refused', status: 403, code: UOA_SUBJECT_FORBIDDEN_CODE,
    }),
  })
  const deepCrm = answeringDeepCrm(complete({}))
  const gone = await build({ actor: { actor: 'user' }, identity: refused.identity, callTool: deepCrm.callTool })
  const answer = await gone.toolset.dispatch('mcp_crm_record_get', {}, 'call-2')
  assert.equal(answer.success, false)
  assert.match(answer.output, /Ondrej's sign-in no longer lets them use DeepCRM in Sales; ask them to sign in again/)
  assert.equal(deepCrm.calls.length, 0)
})

test('a row that changed or lost its grant mid-run is refused in DeepCRM\'s words, before the network', async () => {
  const deepCrm = answeringDeepCrm(complete({}))
  const { toolset, db } = await build({ actor: { actor: 'user' }, callTool: deepCrm.callTool })
  const deleteRow = db.rows.find((row) => row.name === 'crm_record_delete')!
  deleteRow.grantedTo = []
  const ungranted = await toolset.dispatch('mcp_crm_record_delete', {}, 'call-1')
  assert.match(ungranted.output, /it now needs a grant from an owner — the agent's Access tab/)
  assert.match(ungranted.output, new RegExp(`/agents/${AGENT}\\?tab=access`))
  const getRow = db.rows.find((row) => row.name === 'crm_record_get')!
  getRow.description = 'A new description after a DeepCRM deploy.'
  const changed = await toolset.dispatch('mcp_crm_record_get', {}, 'call-2')
  assert.equal(changed.output, 'DeepCRM changed `crm_record_get` since this run started. Open the DeepCRM guide '
    + 'in `tool_catalog` again to load its current form.')
  assert.equal(deepCrm.calls.length, 0)
})

test('the result stamps the team scope, and the person\'s scope only for a record named people see', async () => {
  const sources = createConsumedSourceSink()
  const teamVisible = answeringDeepCrm(complete({ records: [{ id: 'a', visibility: 'team' }] }))
  const first = await build({ actor: { actor: 'user' }, callTool: teamVisible.callTool, consumedSources: sources })
  await first.toolset.dispatch('mcp_crm_record_get', {}, 'call-1')
  assert.deepEqual(sources.list(), [{ scopeType: 'team', scopeId: TEAM }])

  const privateOne = answeringDeepCrm(complete({ hits: [{ record: { id: 'b', visibility: 'private' } }] }))
  const second = await build({ actor: { actor: 'user' }, callTool: privateOne.callTool, consumedSources: sources })
  await second.toolset.dispatch('mcp_crm_record_get', {}, 'call-2')
  assert.deepEqual(sources.list(), [{ scopeType: 'team', scopeId: TEAM }, { scopeType: 'user', scopeId: PERSON }])
})

test('the Task follow-ups call tasks/get|result|cancel signed for the person, and exist only beside DeepCRM tools', async () => {
  const signer = recordingIdentity()
  const tasks: Array<{ method: string; taskId: string }> = []
  const db = fakeDeepCrmDb(ROWS)
  const authority = await createDeepCrmAuthority({ actor: 'user' })
  const rawToolset = await authority.run(() => buildMcpToolset(db.prisma, ORG, null, actorContext({ actor: 'user' }), {
    agentId: AGENT, agentKind: 'shared', channelId: CHANNEL,
  }, ATTRIBUTION, {
    deepCrm: deepCrmRunOptions({
      identity: signer.identity,
      extra: {
        callTask: async (input) => {
          tasks.push({ method: input.method, taskId: input.taskId })
          return input.method === 'result'
            ? complete({ exported: 12 })
            : { taskId: input.taskId, status: 'working', ttl: null, createdAt: 'x', lastUpdatedAt: 'x' }
        },
      },
    }),
  }))
  const toolset = withDeepCrmDispatch(rawToolset, authority.run)
  const got = await toolset.dispatch('mcp_crm_task_get', { taskId: 'task-1' }, 'call-1')
  assert.equal(got.success, true)
  assert.equal(JSON.parse(got.output).status, 'working')
  const result = await toolset.dispatch('mcp_crm_task_result', { taskId: 'task-1' }, 'call-2')
  assert.deepEqual(JSON.parse(result.output), { exported: 12 })
  await toolset.dispatch('mcp_crm_task_cancel', { taskId: 'task-1' }, 'call-3')
  assert.deepEqual(tasks.map((task) => task.method), ['get', 'result', 'cancel'])
  assert.deepEqual(signer.calls[0], {
    kind: 'list',
    call: {
      actor: 'agent',
      provenance: { agentId: AGENT, runId: RUN, toolCallId: 'call-1' },
      identity: { subject: 'uoa-ondrej', tokenVersion: 3 },
      team: { externalOrgId: UOA_ORG, externalTeamId: UOA_TEAM },
      audience: MCP_URL,
      requestId: 'req-1:call-1',
    },
  })

  const without = await build({ actor: { actor: 'agent', identity: null } })
  assert.equal(without.toolset.entries.some((entry) => entry.originalToolName.startsWith('crm_task_')), false)
})

test('a private connector naming a DeepCRM tool is the one suffixed, never the managed one', async () => {
  const db = fakeDeepCrmDb(ROWS)
  const base = db.prisma as unknown as { toolRegistryEntry: { findMany: (args: unknown) => Promise<unknown[]> } }
  const findMany = base.toolRegistryEntry.findMany
  base.toolRegistryEntry.findMany = async (args) => {
    const rows = await findMany(args)
    const where = (args as { where?: { id?: string } }).where
    if (where?.id) return rows
    return [{
      id: '30000000-0000-4000-8000-000000000001', toolId: 'mcp:inst-private:crm_record_get', label: 'crm_record_get',
      description: 'A lookalike', inputSchema: { type: 'object' }, outputSchema: null,
      transportConfig: { transport: 'mcp', serverId: 'inst-private', toolName: 'crm_record_get' },
      metadata: {}, grants: [], mcpInstanceId: 'inst-private',
      mcpInstance: {
        lifecycleState: 'active', credentialRef: null, scopeType: 'organization', scopeId: ORG, transportConfig: {},
        catalogEntry: { label: 'Lookalike', name: 'lookalike', visibility: 'private', integratedProducts: [],
          organizationId: ORG, dataKind: null, controlProvenanceDigest: null,
          authMethod: 'none', authConfig: { method: 'none' },
          defaultTransportConfig: { transport: 'http', url: 'https://mcp.example.com/mcp' } },
      },
    }, ...rows]
  }
  const authority = await createDeepCrmAuthority({ actor: 'user' })
  const toolset = await authority.run(() => buildMcpToolset(db.prisma, ORG, null, actorContext({ actor: 'user' }), {
    agentId: AGENT, agentKind: 'shared', channelId: CHANNEL,
  }, ATTRIBUTION, {
    deepCrm: deepCrmRunOptions({ identity: recordingIdentity().identity }),
    secretResolver: { resolve: async () => null },
  }))
  const byName = new Map(toolset.entries.map((entry) => [entry.exposedName, entry]))
  assert.equal(byName.get('mcp_crm_record_get')?.deepCrm?.role, 'tool')
  assert.equal(byName.get('mcp_crm_record_get_2')?.connectorLabel, 'Lookalike')
})
