import assert from 'node:assert/strict'
import test from 'node:test'

import { loadAgentToolCatalog } from '@nessie/team-admin'

import { PEER_PROJECT_TOOL_IDS, resolveProjectDelegatedToolIds } from '../execute/run-tool-admission.js'
import {
  AGENT_ID,
  NEW_CHANNEL_ID,
  ORG_ID,
  PROJECT_ID,
  SECOND_AGENT_ID,
  TARGET_CHANNEL_ID,
  TEAM_ID,
  THREAD_ID,
  USER_ID,
  buildAgentRow,
  buildContext,
  rejection,
  runAgentCreateTool,
  runAgentListTool,
  runChannelCreateTool,
} from './provisioning.test-support.js'

test('channel_create makes the acting user the owner of a channel in the run team', async () => {
  const created: Array<Record<string, unknown>> = []
  const context = buildContext('member', {
    team: {
      // Read twice: `canPlaceChannelInTeam` selects `systemManaged`, the
      // explicit project resolver selects the canonical project. One superset
      // row serves both.
      findUnique: async () => ({
        project: { id: PROJECT_ID, organizationId: ORG_ID },
        projects: [{ id: PROJECT_ID, organizationId: ORG_ID }],
        systemManaged: false,
      }),
    },
    // One superset row: the explicit project resolver reads `teamId`, and
    // placement reads `channelRoot` to know it is a real project.
    project: {
      count: async () => 1,
      findUnique: async () => ({ channelRoot: false, teamId: TEAM_ID }),
    },
    // Placing a channel in a team requires standing in it; a plain org member
    // gets that standing from their team membership, not their org role.
    teamMember: {
      findFirst: async () => ({ role: 'member' }),
      findUnique: async () => ({ role: 'member' }),
    },
    // Adding a room to an existing project changes that project, so the acting
    // user must be a member of it (`canModifyProject`).
    projectMember: { count: async () => 1, findFirst: async () => null },
    // `mapChannelRecord` computes `viewerCanManage` through `canModifyChannel`,
    // which re-reads the channel row and the creator's channel membership.
    channelMember: {
      findUnique: async () => ({ role: 'owner' }),
      // `mapChannelRecord` answers `viewerIsMember` for the composer with a
      // count. The creator is in the channel they just made.
      count: async () => 1,
    },
    channel: {
      findFirst: async () => null,
      findUnique: async () => ({
        id: NEW_CHANNEL_ID,
        organizationId: ORG_ID,
        systemChannelType: null,
        teamId: TEAM_ID,
      }),
      create: async (input: { data: Record<string, unknown> }) => {
        created.push(input.data)
        return {
          id: NEW_CHANNEL_ID,
          label: 'Release planning',
          slug: 'release-planning',
          type: 'standard',
          systemChannelType: null,
          dmKey: null,
          visibility: 'protected',
          organizationId: ORG_ID,
          projectId: PROJECT_ID,
          project: { channelRoot: false, id: PROJECT_ID, name: 'Nessie' },
          teamId: TEAM_ID,
          topic: null,
          description: null,
          archivedAt: null,
          createdAt: new Date('2026-01-01T00:00:00Z'),
          updatedAt: new Date('2026-01-01T00:00:00Z'),
          team: { name: 'Core' },
        }
      },
    },
    thread: { findFirst: async () => ({ id: THREAD_ID }) },
    $queryRaw: async () => [],
  })

  const result = await runChannelCreateTool(context, {
    label: 'Release planning',
    projectId: PROJECT_ID,
    teamId: TEAM_ID,
    visibility: 'protected',
  })

  assert.equal(created.length, 1)
  assert.equal(created[0]?.teamId, TEAM_ID)
  assert.deepEqual(created[0]?.members, {
    create: { userId: USER_ID, role: 'owner' },
  })
  assert.match(result.outputPreview, /Nessie \/ Core/)
  // A link the Designer can hand over as it is; the id the next call takes is
  // its last segment, so no raw `channelId=` beside it, and no instruction
  // addressed to the model.
  assert.match(
    result.outputPreview,
    /\[#[^\]]+\]\(\/channels\/4f7d1c00-0e64-4d10-a517-0d0b69c1d009\)/,
  )
  assert.doesNotMatch(result.outputPreview, /channelId=|agent_bind_channel/)
  assert.match(result.outputPreview, /^slug=release-planning \| visibility=protected$/m)
})

test('agent_create refuses a tool policy that grants an explicit-grant tool', async () => {
  let createCalls = 0
  const context = buildContext('member', {
    agent: {
      create: async () => {
        createCalls += 1
        return {}
      },
    },
    toolRegistryEntry: { findMany: async () => [] },
  })

  const message = await rejection(
    runAgentCreateTool(context, {
      name: 'Researcher',
      toolPolicy: { deep_water_run_update: true },
    }),
  )

  // The refusal names the path that works — create, then grant with
  // agent_tool_access_set — rather than an owner surface the Designer would
  // relay as "not something I can do here".
  assert.match(message, /Explicit-grant tools are not tool-policy keys/)
  assert.match(message, /agent_tool_access_set/)
  assert.equal(createCalls, 0)
})

// F11 end to end: the catalogue the Designer reads says how to give a board
// tool, agent_create stores what it was told, and run setup lends exactly
// that in the agent's project channel. The catalogue once called these "on by
// default", so a Designer that followed it wrote nothing and built a CTO with
// no ticket tools at all.
test('a Designer-built agent that works a board is created holding the board tools', async () => {
  const created: Array<Record<string, unknown>> = []
  const context = buildContext('member', {
    agent: {
      create: async (input: { data: Record<string, unknown> }) => {
        created.push(input.data)
        return {
          ...buildAgentRow({ channelIds: [], id: AGENT_ID, name: 'CTO', role: 'cto' }),
          ...input.data,
        }
      },
      findFirst: async () => ({
        id: AGENT_ID,
        name: 'CTO',
        projectId: PROJECT_ID,
        speakingStyle: null,
        systemManaged: false,
        systemPrompt: null,
      }),
    },
    agentCoreDocumentMigration: {
      // Core provisioning is covered by its own suites; this catalogue test
      // starts from an already-complete required document pair.
      findUnique: async () => ({ documentCount: 2 }),
    },
    toolRegistryEntry: { findMany: async () => [] },
  })

  const catalogue = await loadAgentToolCatalog(context.prisma, { organizationId: ORG_ID })
  const boardTools = catalogue.togglable.filter((entry) => entry.projectChannelOnly)
  assert.ok(boardTools.some((entry) => entry.key === 'ticket_create'))
  // Following the catalogue: an allow-mode key is granted by writing `true`,
  // a deny-mode one by writing nothing.
  const toolPolicy = Object.fromEntries(
    boardTools.filter((entry) => entry.allowMode).map((entry) => [entry.key, true]),
  )
  assert.equal(Object.keys(toolPolicy).length, boardTools.length)

  const originalWarn = console.warn
  console.warn = () => undefined
  try {
    await runAgentCreateTool(context, { name: 'CTO', role: 'cto', toolPolicy })
  } finally {
    console.warn = originalWarn
  }

  const stored = created[0]?.['toolPolicy'] as Record<string, boolean>
  const lent = resolveProjectDelegatedToolIds(true, stored)
  for (const entry of boardTools) {
    assert.equal(stored[entry.key], true, `${entry.key} is granted`)
    assert.equal(lent.has(entry.key), PEER_PROJECT_TOOL_IDS.has(entry.key), `${entry.key} is lent`)
  }
  assert.ok(lent.has('ticket_create'))
  assert.equal(resolveProjectDelegatedToolIds(true, {}).size, 0, 'an unwritten grant lends nothing')
})

test('agent_create runs the shared avatar seam and survives it failing', async () => {
  const created: Array<Record<string, unknown>> = []
  // No model client on this run: the seam reports and resolves to no avatar,
  // because a picture is never worth failing a creation for.
  const context = buildContext('member', {
    agent: {
      create: async (input: { data: Record<string, unknown> }) => {
        created.push(input.data)
        return {
          ...buildAgentRow({ channelIds: [], id: AGENT_ID, name: 'Researcher', role: 'assistant' }),
          ...input.data,
        }
      },
      findFirst: async () => ({
        id: AGENT_ID,
        name: 'Researcher',
        projectId: PROJECT_ID,
        speakingStyle: null,
        systemManaged: false,
        systemPrompt: null,
      }),
    },
    agentCoreDocumentMigration: {
      // Core provisioning is covered end to end in the knowledge/API suites;
      // this avatar-seam unit starts from the idempotent completed state.
      findUnique: async () => ({ documentCount: 2 }),
    },
    toolRegistryEntry: { findMany: async () => [] },
  })

  const logged: unknown[][] = []
  const originalWarn = console.warn
  console.warn = (...args: unknown[]) => { logged.push(args) }
  let result
  try {
    result = await runAgentCreateTool(context, { name: 'Researcher' })
  } finally {
    console.warn = originalWarn
  }

  assert.match(result.outputPreview, /Created agent \[Researcher\]/)
  assert.equal(created.length, 1)
  assert.equal(created[0]?.['avatarAttachmentId'], undefined)
  // And it SAYS so. A silent seam is what left a person looking at a blank
  // tile with the agent that built it unable to explain why. The reason is
  // data here; "quote it word for word" is the Designer prompt's rule, because
  // written into this output it was relayed to the person as it stood.
  assert.match(result.outputPreview, /^portrait: none \(reason: "The model service is not configured\."\)$/m)
  assert.doesNotMatch(result.outputPreview, /word for word|Tell them/)
  // A person is handed links, not the UUIDs the tool used to print.
  assert.match(result.outputPreview, new RegExp(`\\[Researcher\\]\\(/admin/agents/${AGENT_ID}\\)`))
  assert.doesNotMatch(result.outputPreview, /agentId=|channelId=/)
  assert.match(result.outputPreview, /^Lives in: nowhere yet — add it to any channel\.$/m)
  // And an operator can read it without the chat transcript, exactly as
  // `POST /api/agents` already logs it.
  assert.equal(logged.length, 1)
  assert.match(String(logged[0]?.[0]), /\[worker\.agent-avatar\] generation failed for "Researcher"/)
  assert.match(String(logged[0]?.[1]), /model service is not configured/)
})

test('agent_list gives a member the agents they may see, with the ids bind and trigger need', async () => {
  const queries: Array<Record<string, unknown>> = []
  const context = buildContext('member', {
    agent: {
      findMany: async (args: Record<string, unknown>) => {
        queries.push(args)
        return [
          buildAgentRow({
            channelIds: [TARGET_CHANNEL_ID],
            id: AGENT_ID,
            name: 'Hardware Watch',
            role: 'monitor',
          }),
        ]
      },
    },
    channel: {
      findMany: async () => [{ id: TARGET_CHANNEL_ID, label: 'ops' }],
    },
  })

  const result = await runAgentListTool(context, {})

  // A member reaches an agent through a channel they can see it in, or because
  // they steward it. `agent_list` carries the complete shared document/agent
  // predicate rather than extracting its OR arms, so reachability is nested
  // under the shared visibility fragment.
  const where = queries[0]?.where as {
    AND: Array<Record<string, unknown>>
    OR: Array<{ AND?: Array<{ OR?: Array<Record<string, unknown>> }> }>
    organizationId: string
  }
  assert.equal(where.organizationId, ORG_ID)
  assert.deepEqual(where.AND, [{
    OR: [
      { visibility: 'team' },
      {
        organizationId: ORG_ID,
        ownerUserId: USER_ID,
        parentAgentId: null,
        visibility: 'private',
      },
    ],
  }])
  assert.equal(where.OR.length, 1)
  const reachability = where.OR[0]?.AND?.[0]?.OR ?? []
  assert.deepEqual(
    (reachability[0] as { bindings: { some: { channel: unknown } } }).bindings.some.channel,
    {
      organizationId: ORG_ID,
      OR: [{ visibility: 'public' }, { members: { some: { userId: USER_ID } } }],
    },
  )
  // Ownership is exact-pointer scoped to this organization and excludes
  // spawned subtask children; current membership is established upstream.
  assert.deepEqual(reachability[1], {
    organizationId: ORG_ID,
    ownerUserId: USER_ID,
    parentAgentId: null,
  })
  assert.equal(
    reachability.some((branch) => 'bindings' in branch && 'none' in (branch.bindings as object)),
    false,
    'a member must not get the owner-only unbound branch',
  )

  // Each row is links a person can be handed; the ids bind and trigger take
  // are their last segments, and no raw `key=<uuid>` is left.
  assert.match(result.outputPreview, /Agents \(1\)/)
  assert.equal(
    result.outputPreview.split('\n')[1],
    `- [Hardware Watch](/admin/agents/${AGENT_ID}) | role=monitor | [#ops](/channels/${TARGET_CHANNEL_ID})`,
  )
  assert.doesNotMatch(result.outputPreview, /agentId=|channelId=/)
})

test('agent_list gives an owner unbound agents too, and narrows on a named one', async () => {
  const queries: Array<Record<string, unknown>> = []
  const context = buildContext('owner', {
    agent: {
      findMany: async (args: Record<string, unknown>) => {
        queries.push(args)
        return [
          buildAgentRow({
            channelIds: [],
            id: AGENT_ID,
            name: 'Hardware Watch',
            role: 'monitor',
          }),
          buildAgentRow({
            channelIds: [],
            id: SECOND_AGENT_ID,
            name: 'Release Reporter',
            role: 'writer',
          }),
        ]
      },
    },
    channel: { findMany: async () => [] },
  })

  const result = await runAgentListTool(context, { query: 'hardware' })

  const where = queries[0]?.where as {
    OR: Array<{ AND?: Array<{ OR?: Array<Record<string, unknown>> }> } & Record<string, unknown>>
  }
  // The owner retains the exact shared channel/stewardship branches and gets
  // two additional routes: any in-org binding and no bindings at all.
  assert.ok(
    where.OR.some(
      (branch) =>
        'bindings' in branch
        && 'none' in (branch.bindings as object),
    ),
    'an owner still reaches unbound agents',
  )
  assert.ok(
    (where.OR[0]?.AND?.[0]?.OR ?? []).some((branch) =>
      (branch as { ownerUserId?: string }).ownerUserId === USER_ID,
    ),
    'the ownership branch is present for an owner too',
  )

  assert.match(result.outputPreview, /Agents \(1\)/)
  assert.match(
    result.outputPreview,
    new RegExp(`^- \\[Hardware Watch\\]\\(/admin/agents/${AGENT_ID}\\) \\| role=monitor \\| not in any channel yet$`, 'm'),
  )
  assert.doesNotMatch(result.outputPreview, /Release Reporter/)
})
