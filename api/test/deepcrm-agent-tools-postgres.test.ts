import assert from 'node:assert/strict'

import { MCP_TOOL_DESCRIPTOR_FINGERPRINT_KEY, setAgentToolPolicyForRegistryEntry } from '@nessie/mcp-manage'
import { readUoaTeamName } from '@nessie/team-admin'
import type { DeepCrmAgentToolsResponse } from '@nessie/schemas'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { withUoaRosterEnvironment } from './support/uoa-session-context-fixture.js'

import { registerDeepCrmRoutes } from '../src/routes/integrations/deep-crm.js'
import { registerMcpToolsRoutes } from '../src/routes/mcp/tools.js'
import { enableDeepCrmForTeam } from '../src/services/deepcrm-activation.js'
import { adoptSyncIdentity } from '../src/services/deepcrm-sync.js'
import {
  actorFor,
  DEEPCRM_TEST_URL,
  deepCrmTool,
  FIXTURE_TOOLS,
  freshList,
  routeApp,
  scriptedProbe,
  withDeepCrmSeed,
  type DeepCrmSeed,
} from './deepcrm-postgres-fixture.js'

/**
 * The member-safe read of an agent's DeepCRM tools and the batch grant write
 * behind a group switch (grants-and-picker.md; waves-and-verification.md
 * cases 16 and 17).
 */

/** Project the fixture list onto one team as the enable path does, as its owner. */
const projectTeam = async (s: DeepCrmSeed, teamId: string, externalTeamId: string) => {
  const owner = actorFor(s, s.owner, { orgRole: 'owner', teamRole: 'owner' })
  const team = { externalOrgId: s.externalOrgId, externalTeamId }
  await s.prisma.$transaction((tx) => enableDeepCrmForTeam(tx, {
    actorContext: owner,
    scope: { organizationId: s.organizationId, teamId },
    mcpUrl: DEEPCRM_TEST_URL,
    list: freshList([...FIXTURE_TOOLS, deepCrmTool('crm_note_add', null, null)]),
    syncIdentity: adoptSyncIdentity(owner, { subject: `uoa-${s.owner.id}`, tokenVersion: 3 }, team, new Date()),
    now: new Date(),
  }), { timeout: 30_000 })
  const rows = await s.prisma.toolRegistryEntry.findMany({
    where: { mcpInstance: { scopeId: teamId, organizationId: s.organizationId } },
    select: { id: true, toolId: true },
  })
  return new Map(rows.map((row) => [row.toolId.slice(row.toolId.lastIndexOf(':') + 1), row.id]))
}

const toolsOf = (response: DeepCrmAgentToolsResponse) =>
  new Map(response.teams.flatMap((team) => team.groups.flatMap((group) => group.tools))
    .map((tool) => [tool.name, tool]))

withDeepCrmSeed('the agent-tools read: the worker\'s verdict per row, team scope, and nothing to leak', async (s) => withUoaRosterEnvironment(async () => {
  const ids = await projectTeam(s, s.teamId, s.externalTeamId)
  await projectTeam(s, s.otherTeamId, s.otherExternalTeamId)
  const idOf = (name: string): string => {
    const id = ids.get(name)
    assert.ok(id, name)
    return id
  }
  // One explicit row granted, one granted and then left behind by a changed descriptor.
  for (const name of ['crm_record_delete', 'crm_merge_records']) {
    await setAgentToolPolicyForRegistryEntry(s.prisma, {
      agentId: s.sharedAgentId, enabled: true, organizationId: s.organizationId, toolRegistryEntryId: idOf(name),
    })
  }
  await s.prisma.toolGrant.updateMany({
    where: { agentId: s.sharedAgentId, toolId: idOf('crm_merge_records') },
    data: { config: { [MCP_TOOL_DESCRIPTOR_FINGERPRINT_KEY]: 'an-older-descriptor' } },
  })
  // One standard row switched off by the generic agent save.
  const sharedAgent = await s.prisma.agent.findUniqueOrThrow({ where: { id: s.sharedAgentId } })
  const policy = sharedAgent.toolPolicy as Record<string, boolean>
  await s.prisma.agent.update({
    where: { id: s.sharedAgentId }, data: { toolPolicy: { ...policy, [idOf('crm_record_get')]: false } },
  })
  const hidden = await s.prisma.agent.create({
    data: { organizationId: s.organizationId, name: 'Olga private', visibility: 'private', ownerUserId: s.owner.id },
  })

  const member = actorFor(s, s.member, { orgRole: 'member', teamRole: 'member' })
  const { app, deps, as } = routeApp(s, member)
  let label: string | null = null
  let upstreamStatus = 200
  let unexpected = false
  let labelReads = 0
  registerApiErrorHandler(app)
  registerDeepCrmRoutes(app, deps, scriptedProbe(async () => freshList()), {}, (team, identity) => {
    if (unexpected) throw new Error('private-fixture-detail')
    assert.deepEqual(team, { externalOrgId: s.externalOrgId, externalTeamId: s.externalTeamId })
    return readUoaTeamName(team, identity, {
      resolveHost: async () => ['8.8.8.8'],
      fetchImpl: async (url, init) => {
        assert.equal(new URL(String(url)).pathname,
          `/org/organisations/${s.externalOrgId}/teams/${s.externalTeamId}`)
        const assertion = new Headers(init?.headers).get('X-UOA-Subject-Assertion')
        assert.ok(assertion)
        const claims = JSON.parse(Buffer.from(assertion.split('.')[1]!, 'base64url').toString())
        assert.equal(claims.sub, identity.subject)
        labelReads++
        return upstreamStatus === 200
          ? Response.json({ id: s.externalTeamId, name: label })
          : new Response('', { status: upstreamStatus })
      },
    })
  })
  try {
    const read = (agentId: string) =>
      app.inject({ method: 'GET', url: `/api/integrations/products/deep-crm/agent-tools?agentId=${agentId}` })

    const shared = await read(s.sharedAgentId)
    assert.equal(shared.statusCode, 200, shared.body)
    const body = shared.json().data as DeepCrmAgentToolsResponse
    assert.equal(body.agentKind, 'shared')
    assert.equal(body.viewerCanGrant, false)
    assert.deepEqual(body.teams.map((team) => team.teamId), [s.teamId], 'a team the viewer is not in is absent')
    const [team] = body.teams
    assert.equal(team?.teamName, null, 'missing current labels retain the selected stable team and tools')
    label = 'Sales from current UOA'
    assert.equal((await read(s.sharedAgentId)).json().data.teams[0].teamName, label)
    assert.equal((await s.prisma.team.findUniqueOrThrow({ where: { id: s.teamId } })).name, null)
    assert.ok(labelReads >= 2, 'each read consults the current UOA transport')
    assert.deepEqual(team?.counts, { tools: 5, enabled: 2, explicit: 3 })
    assert.deepEqual(team?.groups.map((group) => group.id), ['schema', 'records', 'search-quality', 'other'])
    assert.deepEqual(team?.groups.find((group) => group.id === 'records')?.tools.map((tool) => tool.name),
      ['crm_record_get', 'crm_record_delete'], 'tools keep DeepCRM\'s order inside a group')
    const tools = toolsOf(body)
    assert.deepEqual(
      [...tools.values()].map(({ name, access, enabled, stale }) => ({ name, access, enabled, stale })),
      [
        { name: 'crm_schema_get', access: 'standard', enabled: true, stale: false },
        { name: 'crm_record_get', access: 'standard', enabled: false, stale: false },
        { name: 'crm_record_delete', access: 'explicit', enabled: true, stale: false },
        { name: 'crm_merge_records', access: 'explicit', enabled: false, stale: true },
        { name: 'crm_note_add', access: 'explicit', enabled: false, stale: false },
      ],
    )
    assert.equal(tools.get('crm_record_delete')?.exposedName, 'mcp_crm_record_delete')
    const wire = shared.body
    for (const leak of [DEEPCRM_TEST_URL, '8.8.8.8', 'transport', 'credential', 'serverId', 'inputSchema', 'http']) {
      assert.equal(wire.includes(leak), false, `the read carries no ${leak}`)
    }

    // The projection's own auto-grant to the PA is pinned to a fingerprint the
    // row never has (an absent output schema is fingerprinted as a missing key,
    // the persisted row as null), so the PA is granted here the way an owner
    // would, and the read is asked what the worker would decide.
    for (const name of ['crm_record_delete', 'crm_merge_records', 'crm_note_add']) {
      await setAgentToolPolicyForRegistryEntry(s.prisma, {
        agentId: s.personalAssistantId, enabled: true, organizationId: s.organizationId,
        toolRegistryEntryId: idOf(name),
      })
    }
    const assistant = await read(s.personalAssistantId)
    assert.equal(assistant.statusCode, 200, assistant.body)
    const assistantBody = assistant.json().data as DeepCrmAgentToolsResponse
    assert.equal(assistantBody.agentKind, 'personal_assistant')
    assert.equal(assistantBody.viewerCanEdit, false)
    assert.deepEqual(
      [...toolsOf(assistantBody).values()].filter((tool) => !tool.enabled).map((tool) => tool.name),
      [],
      'the Personal Assistant holds every DeepCRM tool of its teams',
    )

    assert.equal((await read(hidden.id)).statusCode, 404, 'an agent the viewer cannot see is not found')

    as({
      ...actorFor(s, s.owner, { orgRole: 'owner', teamRole: 'owner' }),
      actionContext: {
        ...actorFor(s, s.owner, { orgRole: 'owner', teamRole: 'owner' }).actionContext,
        requestId: 'owner-both-teams',
        uoaTeamRoles: { [s.externalTeamId]: 'owner', [s.otherExternalTeamId]: 'member' },
      },
    })
    const owner = (await read(s.sharedAgentId)).json().data as DeepCrmAgentToolsResponse
    assert.equal(owner.viewerCanGrant, true)
    assert.equal(owner.teams.length, 1, 'one section, the selected team’s, though the viewer is in two')
    for (const url of [
      `/api/integrations/products/deep-crm/agent-tools?agentId=${s.sharedAgentId}`,
      '/api/integrations/products/deep-crm/tool-groups',
    ]) {
      upstreamStatus = 403
      assert.equal((await app.inject(url)).statusCode, 403, 'current UOA denial remains a refusal')
      upstreamStatus = 503
      assert.equal((await app.inject(url)).statusCode, 503, 'current UOA outage remains retryable')
      unexpected = true
      const failure = await app.inject(url)
      assert.equal(failure.statusCode, 500, 'unknown failures are not identity denials')
      assert.ok(!failure.body.includes('private-fixture-detail'))
      unexpected = false
    }
  } finally { await app.close() }
}))

withDeepCrmSeed('the batch grant: organisation admin required, all or nothing, named refusals, one audit row', async (s) => {
  const ids = await projectTeam(s, s.teamId, s.externalTeamId)
  const idOf = (name: string): string => {
    const id = ids.get(name)
    assert.ok(id, name)
    return id
  }
  let actor = actorFor(s, s.owner, { orgRole: 'owner', teamRole: 'owner' })
  const { app, deps } = routeApp(s, actor)
  registerMcpToolsRoutes(app, {
    ...deps,
    requireActorContext: () => actor,
  } as unknown as Parameters<typeof registerMcpToolsRoutes>[1])
  const patch = (agentId: string, entries: Array<{ toolRegistryEntryId: string; enabled: boolean }>) =>
    app.inject({ method: 'PATCH', url: `/api/mcp/tools/policy-targets/${agentId}`, payload: { entries } })
  const grantsOf = () => s.prisma.toolGrant.findMany({
    where: { agentId: s.sharedAgentId, state: 'allowed' }, select: { toolId: true },
  })

  const explicit = ['crm_record_delete', 'crm_merge_records'].map((name) => ({ toolRegistryEntryId: idOf(name), enabled: true }))

  const standard = await patch(s.sharedAgentId, [...explicit, { toolRegistryEntryId: idOf('crm_record_get'), enabled: true }])
  assert.equal(standard.statusCode, 400)
  assert.equal(standard.json().error.code, 'TOOL_EXPLICIT_POLICY_NOT_SUPPORTED')
  assert.equal(standard.json().error.details.toolRegistryEntryId, idOf('crm_record_get'))
  assert.equal((await grantsOf()).length, 0, 'a refused batch writes nothing')

  const gone = '00000000-0000-4000-8000-00000000dead'
  const missing = await patch(s.sharedAgentId, [...explicit, { toolRegistryEntryId: gone, enabled: true }])
  assert.equal(missing.statusCode, 404)
  assert.equal(missing.json().error.code, 'TOOL_REGISTRY_ENTRY_NOT_FOUND')
  assert.equal(missing.json().error.details.toolRegistryEntryId, gone)

  const noAgent = await patch('00000000-0000-4000-8000-00000000beef', explicit)
  assert.equal(noAgent.statusCode, 404)
  assert.equal(noAgent.json().error.code, 'AGENT_TOOL_POLICY_TARGET_NOT_FOUND')

  const twice = await patch(s.sharedAgentId, [explicit[0]!, explicit[0]!])
  assert.equal(twice.statusCode, 400)

  actor = actorFor(s, s.member, { orgRole: 'member', teamRole: 'owner' })
  assert.equal((await patch(s.sharedAgentId, explicit)).statusCode, 403, 'team ownership alone cannot grant protected tools')

  actor = actorFor(s, s.admin, { orgRole: 'admin', teamRole: 'owner' })
  const granted = await patch(s.sharedAgentId, explicit)
  assert.equal(granted.statusCode, 200, granted.body)
  assert.deepEqual(granted.json().data.toolPolicy, { [idOf('crm_record_delete')]: true, [idOf('crm_merge_records')]: true })
  assert.deepEqual((await grantsOf()).map((grant) => grant.toolId).sort(),
    [idOf('crm_record_delete'), idOf('crm_merge_records')].sort())
  const audit = await s.prisma.auditLog.findFirst({
    where: { organizationId: s.organizationId, action: 'agent.tool_policy.batch_set' },
  })
  assert.equal(audit?.resourceId, s.sharedAgentId)
  assert.deepEqual((audit?.metadata as { entries: unknown }).entries, explicit)
})
