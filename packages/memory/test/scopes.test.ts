import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import {
  constrainScopesToDestination,
  constrainScopesToProjectOnly,
  constrainScopesToProjectWrite,
  isWithinProjectOnlyScopes,
  isWithinProjectWriteScopes,
  resolveAccessibleScopes,
  type AccessibleScopes,
  type DestinationScopeChain,
} from '../src/scopes.js'

type QueryResult = { rowCount?: number | null; rows: Record<string, unknown>[] }

const createPoolStub = (
  handler: (sql: string, params: unknown[] | undefined) => QueryResult,
  guestTeams: string[] = [],
): Pool =>
  ({
    // Nobody is a guest of a team unless a test says so.
    query: async (sql: string, params?: unknown[]) => sql.includes('FROM guest_setups')
      ? { rows: guestTeams.filter((id) => id === params?.[0]).map((id) => ({ id })) }
      : handler(sql, params),
  }) as unknown as Pool

const ORG = '33333333-3333-3333-3333-333333333333'
const AGENT = '99999999-9999-9999-9999-999999999999'
const USER = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const localEntitlements = { kind: 'local' as const, organizationId: ORG, userId: USER }

const zip = (types: string[], ids: string[]): Array<[string, string]> =>
  types.map((type, index) => [type, ids[index]!])

test('user_shared intersects the agent reach with the user membership', async () => {
  const pool = createPoolStub((sql) => {
    if (sql.includes('JOIN agent_bindings')) {
      // Agent is bound to two channels the user can access.
      return {
        rows: [
          { id: 'chan-1', projectId: 'proj-1', teamId: 'team-1' },
          { id: 'chan-2', projectId: 'proj-1', teamId: 'team-1' },
        ],
      }
    }
    if (sql.includes('FROM agents WHERE id')) {
      return { rows: [{ projectId: 'proj-1', teamId: 'team-1' }] }
    }
    if (sql.includes('FROM team_members')) {
      // User is a member of team-1.
      return { rows: [{ id: 'team-1' }] }
    }
    if (sql.includes('FROM project_members')) {
      return { rows: [{ id: 'proj-1' }] }
    }
    if (sql.includes('FROM projects p') && sql.includes('p.id = ANY')) {
      // Both candidate projects are in the run's team.
      return { rows: [{ id: 'proj-1' }] }
    }
    if (sql.includes('organization_members')) {
      return { rowCount: 1, rows: [{}] }
    }
    throw new Error(`Unexpected query: ${sql}`)
  })

  const scopes = await resolveAccessibleScopes(
    {
      agentId: AGENT, entitlements: localEntitlements, mode: 'user_shared', organizationId: ORG,
      teamId: 'team-1', userId: USER,
    },
    pool,
  )

  const pairs = zip(scopes.audienceTypes, scopes.audienceIds)
  assert.deepEqual(scopes.channelIds.sort(), ['chan-1', 'chan-2'])
  assert.ok(pairs.some(([t, i]) => t === 'channel' && i === 'chan-1'))
  assert.ok(pairs.some(([t, i]) => t === 'channel' && i === 'chan-2'))
  assert.ok(pairs.some(([t, i]) => t === 'team' && i === 'team-1'))
  assert.ok(pairs.some(([t, i]) => t === 'project' && i === 'proj-1'))
  assert.ok(pairs.some(([t, i]) => t === 'organization' && i === ORG))
  // A shared agent must never read the user's private memory.
  assert.ok(!pairs.some(([t]) => t === 'user'))
})

test('user_shared drops a team the user is not a member of', async () => {
  const pool = createPoolStub((sql) => {
    if (sql.includes('JOIN agent_bindings')) {
      return { rows: [{ id: 'chan-1', projectId: 'proj-1', teamId: 'team-1' }] }
    }
    if (sql.includes('FROM agents WHERE id')) {
      return { rows: [{ projectId: null, teamId: null }] }
    }
    // User is NOT a member of team-1 or proj-1.
    if (sql.includes('FROM team_members')) {
      return { rows: [] }
    }
    if (sql.includes('FROM project_members')) {
      return { rows: [] }
    }
    if (sql.includes('FROM projects p') && sql.includes('p.id = ANY')) {
      return { rows: [{ id: 'proj-1' }] }
    }
    if (sql.includes('organization_members')) {
      return { rowCount: 1, rows: [{}] }
    }
    throw new Error(`Unexpected query: ${sql}`)
  })

  const scopes = await resolveAccessibleScopes(
    {
      agentId: AGENT, entitlements: localEntitlements, mode: 'user_shared', organizationId: ORG,
      teamId: 'team-1', userId: USER,
    },
    pool,
  )

  const pairs = zip(scopes.audienceTypes, scopes.audienceIds)
  assert.ok(!pairs.some(([t]) => t === 'team'))
  assert.ok(!pairs.some(([t]) => t === 'project'))
  assert.ok(pairs.some(([t, i]) => t === 'channel' && i === 'chan-1'))
})

test('personal_assistant grants the user full accessible scope plus private memory', async () => {
  const pool = createPoolStub((sql) => {
    if (sql.includes('FROM channels c') && !sql.includes('agent_bindings')) {
      return { rows: [{ id: 'chan-1' }, { id: 'chan-2' }] }
    }
    if (sql.includes('FROM team_members')) {
      return { rows: [{ id: 'team-1' }] }
    }
    if (sql.startsWith('SELECT p.id FROM projects p') && sql.includes('project_members')) {
      return { rows: [{ id: 'proj-1' }] }
    }
    if (sql.includes('organization_members')) {
      return { rowCount: 1, rows: [{}] }
    }
    throw new Error(`Unexpected query: ${sql}`)
  })

  const scopes = await resolveAccessibleScopes(
    {
      agentId: AGENT, entitlements: localEntitlements, mode: 'personal_assistant', organizationId: ORG,
      teamId: 'team-1', userId: USER,
    },
    pool,
  )

  const pairs = zip(scopes.audienceTypes, scopes.audienceIds)
  assert.ok(pairs.some(([t, i]) => t === 'channel' && i === 'chan-1'))
  assert.ok(pairs.some(([t, i]) => t === 'team' && i === 'team-1'))
  assert.ok(pairs.some(([t, i]) => t === 'project' && i === 'proj-1'))
  assert.ok(pairs.some(([t, i]) => t === 'organization' && i === ORG))
  // The PA acts as the user, so it reads the user's private memory.
  assert.ok(pairs.some(([t, i]) => t === 'user' && i === USER))
})

test('fresh UOA teams replace local team membership while project and channel grants remain Nessie-owned', async () => {
  const calls: string[] = []
  const pool = createPoolStub((sql) => {
    calls.push(sql)
    if (sql.includes('FROM channels c') && !sql.includes('agent_bindings')) return { rows: [{ id: 'chan-1' }] }
    if (sql.startsWith('SELECT p.id FROM projects p')) return { rows: [{ id: 'project-1' }] }
    if (sql.includes('organization_members')) throw new Error('must not use local org membership')
    if (sql.includes('team_members')) throw new Error('must not use local team membership')
    throw new Error(`Unexpected query: ${sql}`)
  })
  const scopes = await resolveAccessibleScopes({
    agentId: AGENT,
    entitlements: {
      kind: 'uoa', organizationId: ORG, organizationRole: 'member',
      teamIds: ['active-team', 'other-team'], userId: USER,
    },
    // Only the run's team, never every team UOA lists for the person.
    mode: 'personal_assistant', organizationId: ORG, teamId: 'active-team', userId: USER,
  }, pool)

  assert.deepEqual(zip(scopes.audienceTypes, scopes.audienceIds), [
    ['channel', 'chan-1'], ['team', 'active-team'], ['project', 'project-1'],
    ['organization', ORG], ['user', USER],
  ])
  assert.equal(calls.some((sql) => sql.includes('team_members')), false)
})

test('personal_assistant is limited to channels the owner can access', async () => {
  let channelsSql = ''
  let channelsParams: unknown[] | undefined
  const pool = createPoolStub((sql, params) => {
    if (sql.includes('FROM channels c') && !sql.includes('agent_bindings')) {
      channelsSql = sql
      channelsParams = params
      // The membership predicate excludes private channels the owner isn't in;
      // only the public channel and the owner's own private channel come back.
      return { rows: [{ id: 'chan-public' }, { id: 'chan-member' }] }
    }
    if (sql.includes('FROM team_members')) {
      return { rows: [] }
    }
    if (sql.startsWith('SELECT p.id FROM projects p')) {
      return { rows: [] }
    }
    if (sql.includes('organization_members')) {
      return { rowCount: 1, rows: [{}] }
    }
    throw new Error(`Unexpected query: ${sql}`)
  })

  const scopes = await resolveAccessibleScopes(
    {
      agentId: AGENT, entitlements: localEntitlements, mode: 'personal_assistant', organizationId: ORG,
      teamId: 'team-1', userId: USER,
    },
    pool,
  )

  // Owner-scoped: the channels query must filter by visibility + membership, and
  // pass the owner's id so a private channel they were not admitted to is excluded.
  assert.ok(channelsSql.includes('channel_members'))
  assert.ok(channelsSql.includes('visibility'))
  // ...and only inside the run's team.
  assert.deepEqual(channelsParams, [ORG, USER, 'team-1'])
  assert.deepEqual(scopes.channelIds.sort(), ['chan-member', 'chan-public'])
})

test('autonomous is bound by the agent configured scope, with no user-private', async () => {
  const pool = createPoolStub((sql) => {
    if (sql.includes('JOIN agent_bindings')) {
      return { rows: [{ id: 'chan-1', projectId: 'proj-1', teamId: 'team-1' }] }
    }
    if (sql.includes('FROM agents WHERE id')) {
      return { rows: [{ projectId: 'proj-2', teamId: 'team-2' }] }
    }
    if (sql.includes('FROM projects p') && sql.includes('p.id = ANY')) {
      // proj-2 belongs to another team.
      return { rows: [{ id: 'proj-1' }] }
    }
    throw new Error(`Unexpected query: ${sql}`)
  })

  const scopes = await resolveAccessibleScopes(
    { agentId: AGENT, mode: 'autonomous', organizationId: ORG, teamId: 'team-1', userId: null },
    pool,
  )

  const pairs = zip(scopes.audienceTypes, scopes.audienceIds)
  assert.ok(pairs.some(([t, i]) => t === 'channel' && i === 'chan-1'))
  // The run's team only: a team the agent once recorded elsewhere is dropped.
  assert.ok(pairs.some(([t, i]) => t === 'team' && i === 'team-1'))
  assert.ok(!pairs.some(([t, i]) => t === 'team' && i === 'team-2'))
  assert.ok(pairs.some(([t, i]) => t === 'project' && i === 'proj-1'))
  assert.ok(!pairs.some(([t, i]) => t === 'project' && i === 'proj-2'))

  assert.ok(pairs.some(([t, i]) => t === 'organization' && i === ORG))
  assert.ok(!pairs.some(([t]) => t === 'user'))
})

// --- Containment: constrainScopesToDestination -------------------------------
// A run recalls only what its destination room already implies, so cross-scope
// material never enters the run at all. See
// docs/plans/2026-08-11-disclosure-boundaries-build.md.

const DESTINATION: DestinationScopeChain = {
  organizationId: ORG,
  projectId: 'project-1',
  teamId: 'team-1',
  channelId: 'channel-1',
}

const scopesOf = (
  pairs: Array<[string, string]>,
  channelIds: string[] = [],
): AccessibleScopes => ({
  audienceTypes: pairs.map(([type]) => type),
  audienceIds: pairs.map(([, id]) => id),
  channelIds,
})

const pairsOf = (result: AccessibleScopes): Array<[string, string]> =>
  result.audienceTypes.map((type, index) => [type, result.audienceIds[index] ?? ''])

test('containment keeps every scope the destination chain implies', () => {
  const result = constrainScopesToDestination(
    scopesOf([
      ['organization', ORG],
      ['project', 'project-1'],
      ['team', 'team-1'],
      ['channel', 'channel-1'],
    ]),
    DESTINATION,
  )

  assert.deepEqual(pairsOf(result), [
    ['organization', ORG],
    ['project', 'project-1'],
    ['team', 'team-1'],
    ['channel', 'channel-1'],
  ])
})

test('containment drops another project, team, and channel', () => {
  const result = constrainScopesToDestination(
    scopesOf([
      ['project', 'project-2'],
      ['team', 'team-2'],
      ['channel', 'channel-2'],
      ['organization', ORG],
    ]),
    DESTINATION,
  )

  assert.deepEqual(pairsOf(result), [['organization', ORG]])
})

test('containment drops user-private scopes, which no destination implies', () => {
  const result = constrainScopesToDestination(
    scopesOf([
      ['user', USER],
      ['channel', 'channel-1'],
    ]),
    DESTINATION,
  )

  assert.deepEqual(pairsOf(result), [['channel', 'channel-1']])
})

test('containment never admits a foreign organization', () => {
  const result = constrainScopesToDestination(
    scopesOf([['organization', 'other-org']]),
    DESTINATION,
  )

  assert.deepEqual(pairsOf(result), [])
})

test('containment compares the (type, id) pair, not the id alone', () => {
  // A project whose id equals the destination team's id must not be admitted.
  const result = constrainScopesToDestination(
    scopesOf([['project', 'team-1']]),
    DESTINATION,
  )

  assert.deepEqual(pairsOf(result), [])
})

test('containment narrows conversation search to the destination channel', () => {
  const result = constrainScopesToDestination(
    scopesOf([['channel', 'channel-1']], ['channel-1', 'channel-2', 'channel-3']),
    DESTINATION,
  )

  assert.deepEqual(result.channelIds, ['channel-1'])
})

test('containment leaves an empty reach empty', () => {
  const result = constrainScopesToDestination(scopesOf([]), DESTINATION)

  assert.deepEqual(pairsOf(result), [])
  assert.deepEqual(result.channelIds, [])
})

test('containment keeps audienceTypes and audienceIds index-aligned', () => {
  const result = constrainScopesToDestination(
    scopesOf([
      ['project', 'project-2'],
      ['team', 'team-1'],
      ['channel', 'channel-2'],
      ['organization', ORG],
    ]),
    DESTINATION,
  )

  assert.equal(result.audienceTypes.length, result.audienceIds.length)
  assert.deepEqual(pairsOf(result), [
    ['team', 'team-1'],
    ['organization', ORG],
  ])
})

// --- Project-write containment ----------------------------------------------
// A contained run that can write into its project recalls only what every
// project reader already has, because the project write gate refuses a team or
// channel source — the destination's own channel included.

test('project-write containment keeps only the organisation and the destination project', () => {
  const result = constrainScopesToProjectWrite(
    scopesOf([
      ['organization', ORG],
      ['project', 'project-1'],
      ['team', 'team-1'],
      ['channel', 'channel-1'],
      ['project', 'project-2'],
      ['user', USER],
    ], ['channel-1', 'channel-2']),
    DESTINATION,
  )

  assert.deepEqual(pairsOf(result), [
    ['organization', ORG],
    ['project', 'project-1'],
  ])
  // Past-conversation reach is the destination containment's, unchanged.
  assert.deepEqual(result.channelIds, ['channel-1'])
})

test('project-write containment is never wider than destination containment', () => {
  const reach = scopesOf([
    ['organization', 'other-org'],
    ['project', 'team-1'],
    ['team', 'team-1'],
  ])
  assert.deepEqual(pairsOf(constrainScopesToProjectWrite(reach, DESTINATION)), [])
  assert.deepEqual(pairsOf(constrainScopesToDestination(reach, DESTINATION)), [['team', 'team-1']])
})

test('a recalled lineage is within a project write only when every scope is', () => {
  const destination = { organizationId: ORG, projectId: 'project-1' }
  assert.equal(isWithinProjectWriteScopes([], destination), true)
  assert.equal(isWithinProjectWriteScopes([
    { scopeId: ORG, scopeType: 'organization' },
    { scopeId: 'project-1', scopeType: 'project' },
  ], destination), true)
  // A project-audience memory captured from a private DM is still outside.
  assert.equal(isWithinProjectWriteScopes([
    { scopeId: 'project-1', scopeType: 'project' },
    { scopeId: 'dm-1', scopeType: 'channel' },
  ], destination), false)
  assert.equal(isWithinProjectWriteScopes([{ scopeId: 'team-1', scopeType: 'team' }], destination), false)
  assert.equal(isWithinProjectWriteScopes([{ scopeId: 'project-2', scopeType: 'project' }], destination), false)
})

test('project-only containment keeps only the exact ticket project audience', () => {
  const result = constrainScopesToProjectOnly(
    scopesOf([
      ['organization', ORG],
      ['project', 'project-1'],
      ['team', 'team-1'],
      ['channel', 'channel-1'],
      ['project', 'project-2'],
      ['user', USER],
    ], ['channel-1']),
    'project-1',
  )
  assert.deepEqual(pairsOf(result), [['project', 'project-1']])
  assert.deepEqual(result.channelIds, [])
  assert.equal(isWithinProjectOnlyScopes([{ scopeId: 'project-1', scopeType: 'project' }], 'project-1'), true)
  assert.equal(isWithinProjectOnlyScopes([{ scopeId: ORG, scopeType: 'organization' }], 'project-1'), false)
  assert.equal(isWithinProjectOnlyScopes([{ scopeId: 'channel-1', scopeType: 'channel' }], 'project-1'), false)
  assert.equal(isWithinProjectOnlyScopes([
    { scopeId: 'project-1', scopeType: 'project' },
    { scopeId: 'dm-1', scopeType: 'channel' },
  ], 'project-1'), false)
})

test('an agent working for a guest recalls their projects, rooms and own memory, never the team’s or organisation’s',
  async () => {
    const roomQueries: string[] = []
    const reach = async (guestTeams: string[]) => {
      const pool = createPoolStub((sql) => {
        if (sql.includes('FROM channels c')) {
          roomQueries.push(sql)
          return { rows: [{ id: 'chan-1' }] }
        }
        if (sql.includes('FROM team_members')) return { rows: [{ id: 'team-1' }] }
        if (sql.includes('FROM projects p')) return { rows: [{ id: 'proj-1' }] }
        if (sql.includes('organization_members')) return { rowCount: 1, rows: [{}] }
        throw new Error(`Unexpected query: ${sql}`)
      }, guestTeams)
      const scopes = await resolveAccessibleScopes({ agentId: AGENT, entitlements: localEntitlements,
        mode: 'personal_assistant', organizationId: ORG, teamId: 'team-1', userId: USER }, pool)
      return zip(scopes.audienceTypes, scopes.audienceIds)
    }

    assert.deepEqual(await reach(['team-1']), [['channel', 'chan-1'], ['project', 'proj-1'], ['user', USER]])
    assert.match(roomQueries[0]!, /FROM project_members gpm/, 'their rooms are their projects’')
    // Being a guest somewhere else changes nothing here.
    assert.ok((await reach(['team-2'])).some(([type]) => type === 'team'))
    assert.doesNotMatch(roomQueries[1]!, /FROM project_members gpm/)
  })

test('a run with no team resolves no scope at all', async () => {
  const pool = createPoolStub((sql) => {
    throw new Error(`Unexpected query: ${sql}`)
  })
  const scopes = await resolveAccessibleScopes({
    agentId: AGENT, entitlements: localEntitlements, mode: 'personal_assistant',
    organizationId: ORG, teamId: null, userId: USER,
  }, pool)
  assert.deepEqual(scopes, { audienceTypes: [], audienceIds: [], channelIds: [] })
})

test('Clients project-free containment admits no project memory or phantom null scope', () => {
  const scopes = scopesOf([['organization', ORG], ['team', 'team-1'], ['channel', 'channel-1'],
    ['project', 'project-1'], ['project', 'null']])
  assert.deepEqual(pairsOf(constrainScopesToDestination(scopes, { ...DESTINATION, projectId: null })),
    [['organization', ORG], ['team', 'team-1'], ['channel', 'channel-1']])
})
