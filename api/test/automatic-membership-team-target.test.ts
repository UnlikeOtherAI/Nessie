import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'

import { registerTeamAutomaticMembershipRoutes } from '../src/routes/automatic-membership-team.js'
import {
  actorContextFor,
  externalOrgId,
  json,
  organizationId,
  otherOrganizationId,
  rosterDeps,
  teamId as workingTeamId,
  teamRoster,
  withUoaEnv,
  type StubCall,
} from './uoa-team-members-fixture.js'

/**
 * `?team=<id>` on a team's automatic access routes, as on its roster routes:
 * Admin › People offers a team's rules on every team the viewer administers,
 * so the read, the toggle and the repair reach the team the address names.
 * Naming a team grants nothing — UOA is asked whether the caller may add
 * members to that exact team — a team that is not the organisation's own is
 * a 404 before anything leaves, and a rule is only ever touched through the
 * team it belongs to.
 */

const SALES_ID = '00000000-0000-4000-8000-0000000000c2'
const FOREIGN_ID = '00000000-0000-4000-8000-0000000000c4'
const DOMAIN_ID = '00000000-0000-4000-8000-0000000000d1'
const SALES_RULE_ID = '00000000-0000-4000-8000-0000000000e2'
const DESIGN_RULE_ID = '00000000-0000-4000-8000-0000000000e3'

type TeamRow = { externalOrgId: string; externalTeamId: string; id: string; name: string; organizationId: string }

const teams: TeamRow[] = [
  { externalOrgId, externalTeamId: 'team_design', id: workingTeamId, name: 'Design', organizationId },
  { externalOrgId, externalTeamId: 'team_sales', id: SALES_ID, name: 'Sales', organizationId },
  {
    externalOrgId,
    externalTeamId: 'team_foreign',
    id: FOREIGN_ID,
    name: 'Elsewhere',
    organizationId: otherOrganizationId,
  },
]

const rules = [
  { id: SALES_RULE_ID, teamId: SALES_ID },
  { id: DESIGN_RULE_ID, teamId: workingTeamId },
]

type TeamWhere = {
  OR?: Array<{ project?: { organizationId?: string } }>
  id: string
  project?: { organizationId: string }
}

type RuleWhere = { id: string; teamId?: string }

type Seen = {
  audits: Array<Record<string, unknown>>
  created: Array<Record<string, unknown>>
  domainReads: Array<{ rulesTeamId: unknown }>
  ruleLookups: RuleWhere[]
  updates: Array<{ data: Record<string, unknown>; where: unknown }>
}

const makePrisma = (seen: Seen): PrismaClient => {
  const tx = {
    $executeRaw: async () => 0,
    auditLog: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        seen.audits.push(data)
        return data
      },
      findFirst: async () => null,
    },
  }
  return {
    $transaction: async (run: (client: typeof tx) => Promise<unknown>) => run(tx),
    automaticMembershipDomain: {
      // The team read: which team's rules it asked for is the point.
      findMany: async (args: { select: { rules: { where: { teamId?: string } } } }) => {
        seen.domainReads.push({ rulesTeamId: args.select.rules.where.teamId })
        return []
      },
      // `setTeamRule`'s domain check.
      findFirst: async () => ({ id: DOMAIN_ID, status: 'active' }),
    },
    automaticMembershipReconciliation: { findMany: async () => [] },
    automaticMembershipRule: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        seen.created.push(data)
        return { id: 'rule-new', teamId: data.teamId }
      },
      findFirst: async ({ where }: { where: RuleWhere }) => {
        seen.ruleLookups.push(where)
        const rule = rules.find((candidate) => candidate.id === where.id
          && (where.teamId === undefined || where.teamId === candidate.teamId))
        return rule ?? null
      },
      findUnique: async () => null,
      update: async (args: { data: Record<string, unknown>; where: unknown }) => {
        seen.updates.push(args)
        return {}
      },
    },
    scopedSetting: { findMany: async () => [] },
    team: {
      // Both shapes the routes ask: `organizationTeamsWhere` for a named team,
      // and the anchor-project shape `resolveUoaRosterTeam` reads the binding by.
      findFirst: async ({ where }: { where: TeamWhere }) => {
        const organisation = where.project?.organizationId ?? where.OR?.[0]?.project?.organizationId
        const team = teams.find((candidate) => candidate.id === where.id && candidate.organizationId === organisation)
        return team ? { externalOrgId: team.externalOrgId, externalTeamId: team.externalTeamId, id: team.id } : null
      },
      // `setTeamRule`'s check that the team is the organisation's own.
      findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        teams.filter((team) => where.id.in.includes(team.id) && team.organizationId === organizationId)
          .map((team) => ({ id: team.id })),
    },
  } as unknown as PrismaClient
}

const newSeen = (): Seen => ({ audits: [], created: [], domainReads: [], ruleLookups: [], updates: [] })

// UOA's verdict per team: the caller may add members to the teams listed.
const makeApp = (calls: StubCall[], seen: Seen, administers = ['team_design', 'team_sales'],
  rows: unknown[] = teamRoster.data) => {
  const app = Fastify({ logger: false })
  registerTeamAutomaticMembershipRoutes(
    app,
    {
      config: { automaticMembership: { enabled: true } },
      prisma: makePrisma(seen),
      requireActorContext: () => actorContextFor(['member']),
    } as unknown as Parameters<typeof registerTeamAutomaticMembershipRoutes>[1],
    rosterDeps(calls, (call) => {
      const team = /\/teams\/([^/]+)\/members/u.exec(new URL(call.url).pathname)?.[1] ?? ''
      return json({ ...teamRoster, data: rows,
        permissions: { ...teamRoster.permissions, addMember: administers.includes(team) } })
    }),
  )
  return app
}

const pathOf = (call: StubCall | undefined) => new URL(call?.url ?? 'x:').pathname
const codeOf = (body: unknown) => (body as { error: { code: string } }).error.code

test('a malformed roster grants no rule access even when its permissions say addMember', async () => {
  await withUoaEnv(async () => {
    const seen = newSeen()
    const app = makeApp([], seen, ['team_sales'], [...teamRoster.data, { teamRole: 'owner' }])
    try {
      const response = await app.inject({ method: 'GET', url: `/api/v1/identity/team/automatic-membership?team=${SALES_ID}` })
      assert.equal(response.statusCode, 503)
      assert.equal(codeOf(response.json()), 'UOA_ORGANIZATION_ACCESS_UNAVAILABLE')
      assert.deepEqual(seen, newSeen(), 'no rule read or mutation follows an invalid authority response')
    } finally {
      await app.close()
    }
  })
})

test('a team’s rules are read for the team the address names, as UOA authorises it', async () => {
  await withUoaEnv(async () => {
    const calls: StubCall[] = []
    const seen = newSeen()
    const app = makeApp(calls, seen)
    const res = await app.inject({ method: 'GET', url: `/api/v1/identity/team/automatic-membership?team=${SALES_ID}` })
    assert.equal(res.statusCode, 200)
    // The gate asked about Sales, with the caller's own assertion.
    assert.equal(pathOf(calls[0]), `/org/organisations/${externalOrgId}/teams/team_sales/members`)
    assert.ok(calls[0]?.subjectAssertion)
    assert.deepEqual(seen.domainReads, [{ rulesTeamId: SALES_ID }])
    await app.close()
  })
})

test('with no team named, the working team’s rules are read, as before', async () => {
  await withUoaEnv(async () => {
    const calls: StubCall[] = []
    const seen = newSeen()
    const app = makeApp(calls, seen)
    const res = await app.inject({ method: 'GET', url: '/api/v1/identity/team/automatic-membership' })
    assert.equal(res.statusCode, 200)
    assert.equal(pathOf(calls[0]), `/org/organisations/${externalOrgId}/teams/team_design/members`)
    assert.deepEqual(seen.domainReads, [{ rulesTeamId: workingTeamId }])
    await app.close()
  })
})

test('a team that is not the organisation’s own is a 404 before anything leaves', async () => {
  await withUoaEnv(async () => {
    for (const team of [FOREIGN_ID, '00000000-0000-4000-8000-0000000000ff']) {
      const calls: StubCall[] = []
      const seen = newSeen()
      const app = makeApp(calls, seen)
      const res = await app.inject({ method: 'GET', url: `/api/v1/identity/team/automatic-membership?team=${team}` })
      assert.equal(res.statusCode, 404, team)
      assert.equal(codeOf(res.json()), 'TEAM_NOT_FOUND')
      assert.deepEqual(calls, [])
      assert.deepEqual(seen.domainReads, [])
      await app.close()
    }
  })
})

test('naming a team the caller does not administer grants nothing', async () => {
  await withUoaEnv(async () => {
    const calls: StubCall[] = []
    const seen = newSeen()
    // An administrator of the team they are working in, and not of Sales.
    const app = makeApp(calls, seen, ['team_design'])
    const res = await app.inject({ method: 'GET', url: `/api/v1/identity/team/automatic-membership?team=${SALES_ID}` })
    assert.equal(res.statusCode, 403)
    assert.equal(codeOf(res.json()), 'TEAM_ADMIN_REQUIRED')
    assert.equal(pathOf(calls[0]), `/org/organisations/${externalOrgId}/teams/team_sales/members`)
    assert.deepEqual(seen.domainReads, [])
    await app.close()
  })
})

test('a repair reaches the named team’s rule and is recorded against that team', async () => {
  await withUoaEnv(async () => {
    const calls: StubCall[] = []
    const seen = newSeen()
    const app = makeApp(calls, seen)
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/identity/team/automatic-membership/rules/${SALES_RULE_ID}/reauthorize?team=${SALES_ID}`,
    })
    assert.equal(res.statusCode, 200)
    assert.deepEqual(seen.ruleLookups[0], {
      domain: { organizationId },
      id: SALES_RULE_ID,
      teamId: SALES_ID,
    })
    // The caller's own live identity is what is stamped.
    assert.equal(seen.updates.length, 1)
    assert.equal(seen.updates[0]?.data.authorizedByUoaSub, 'usr_ada')
    assert.equal(seen.audits[0]?.action, 'organization.automatic_membership.rule_reauthorized')
    assert.deepEqual(seen.audits[0]?.metadata, { scope: 'team', teamId: SALES_ID })
    await app.close()
  })
})

test('naming one team never reaches another team’s rule', async () => {
  await withUoaEnv(async () => {
    const calls: StubCall[] = []
    const seen = newSeen()
    const app = makeApp(calls, seen)
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/identity/team/automatic-membership/rules/${DESIGN_RULE_ID}/reauthorize?team=${SALES_ID}`,
    })
    assert.equal(res.statusCode, 404)
    assert.equal(codeOf(res.json()), 'AUTOMATIC_MEMBERSHIP_NOT_FOUND')
    assert.deepEqual(seen.updates, [])
    assert.deepEqual(seen.audits, [])
    await app.close()
  })
})

test('a team’s toggle attaches the named team to the domain', async () => {
  await withUoaEnv(async () => {
    const calls: StubCall[] = []
    const seen = newSeen()
    const app = makeApp(calls, seen)
    const res = await app.inject({
      method: 'PUT',
      payload: { enabled: true },
      url: `/api/v1/identity/team/automatic-membership/domains/${DOMAIN_ID}?team=${SALES_ID}`,
    })
    assert.equal(res.statusCode, 200)
    assert.equal(seen.created.length, 1)
    assert.equal(seen.created[0]?.teamId, SALES_ID)
    assert.equal(seen.created[0]?.createdScope, 'team')
    assert.equal(seen.audits[0]?.action, 'organization.automatic_membership.rule_changed')
    assert.deepEqual(seen.audits[0]?.metadata, { addedTeamIds: [SALES_ID], removedTeamIds: [] })
    await app.close()
  })
})
