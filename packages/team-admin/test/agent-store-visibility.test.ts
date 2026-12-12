import assert from 'node:assert/strict'
import test from 'node:test'

import { NO_SELECTED_TEAM_ID } from '@nessie/db'

import {
  agentListingAudienceArms,
  agentListingVisibleSql,
  agentListingVisibleWhere,
  type AgentStoreReader,
} from '../src/index.js'

/**
 * One visibility rule, two renderers (03-architecture.md, invariant 3). These
 * pin the structure both walk; the database suite proves the two return the
 * same rows. A work reader also never reads a family's listing, and a family
 * reader reads only its own team's (agent-store.md → "Interfaces").
 */

const viewer: AgentStoreReader = {
  interface: 'work',
  organizationId: '11111111-1111-4111-8111-111111111111',
  teamId: '22222222-2222-4222-8222-222222222222',
  userId: '33333333-3333-4333-8333-333333333333',
}
const family: AgentStoreReader = { ...viewer, interface: 'family' }
const NOT_FROM_A_FAMILY = {
  team: { scopedSettings: { none: { key: 'team.interface', scope: 'team', value: { equals: 'family' } } } },
}

test('the three audience arms, each pinning only what it names', () => {
  assert.deepEqual(agentListingAudienceArms(viewer), [
    { audience: 'global', pins: {} },
    { audience: 'organization', pins: { organizationId: viewer.organizationId } },
    { audience: 'team', pins: { organizationId: viewer.organizationId, teamId: viewer.teamId } },
  ])
})

test('a family reads its own team listings at every audience, and none of another team', () => {
  const own = { organizationId: viewer.organizationId, teamId: viewer.teamId }
  assert.deepEqual(agentListingAudienceArms(family), [
    { audience: 'global', pins: own },
    { audience: 'organization', pins: own },
    { audience: 'team', pins: own },
  ])
  assert.deepEqual(agentListingVisibleWhere(family), {
    AND: [
      { status: 'listed' },
      { OR: ['global', 'organization', 'team'].map((audience) => ({ audience, ...own })) },
    ],
  })
})

test('the Prisma filter is listed AND one of the arms, wrapped so a caller cannot replace it by spreading', () => {
  assert.deepEqual(agentListingVisibleWhere(viewer), {
    AND: [
      { status: 'listed' },
      {
        OR: [
          { audience: 'global' },
          { audience: 'organization', organizationId: viewer.organizationId },
          { audience: 'team', organizationId: viewer.organizationId, teamId: viewer.teamId },
        ],
      },
      NOT_FROM_A_FAMILY,
    ],
  })
  assert.deepEqual(Object.keys(agentListingVisibleWhere(viewer)), ['AND'])
})

test('a viewer missing its team or organisation matches nothing on that arm rather than everything', () => {
  const arms = agentListingAudienceArms({ ...viewer, organizationId: '', teamId: undefined as unknown as string })
  assert.deepEqual(arms[1]?.pins, { organizationId: NO_SELECTED_TEAM_ID })
  assert.deepEqual(arms[2]?.pins, { organizationId: NO_SELECTED_TEAM_ID, teamId: NO_SELECTED_TEAM_ID })
  for (const arm of arms) {
    for (const value of Object.values(arm.pins)) assert.notEqual(value, undefined)
  }
})

test('the SQL twin renders the same arms with every value bound', () => {
  const sql = agentListingVisibleSql(viewer, 'l')
  assert.equal(sql.text, [
    '(l."status" = $1::"AgentListingStatus" AND (',
    '(l."audience" = $2::"AgentListingAudience")',
    ' OR (l."audience" = $3::"AgentListingAudience" AND l."organization_id" = $4::uuid)',
    ' OR (l."audience" = $5::"AgentListingAudience" AND l."organization_id" = $6::uuid AND l."team_id" = $7::uuid)',
    ') AND NOT EXISTS (',
    '\n    SELECT 1 FROM "scoped_settings" AS family_setting',
    '\n    WHERE family_setting."team_id" = l."team_id"',
    '\n      AND family_setting."scope" = \'team\'::"SettingScope"',
    '\n      AND family_setting."key" = $8',
    '\n      AND family_setting."value" = to_jsonb($9::text)))',
  ].join(''))
  assert.deepEqual(sql.values, [
    'listed',
    'global',
    'organization', viewer.organizationId,
    'team', viewer.organizationId, viewer.teamId,
    'team.interface', 'family',
  ])
  // A family's arms are already its own team's: no clause about other teams.
  assert.equal(agentListingVisibleSql(family, 'l').text.includes('scoped_settings'), false)
})

test('the SQL twin refuses an alias it would have to interpolate unsafely', () => {
  for (const alias of ['l; DROP TABLE agent_listings', 'L', '"l"', '', '1l', 'l.x']) {
    assert.throws(() => agentListingVisibleSql(viewer, alias), /not a plain SQL alias/, alias)
  }
  assert.doesNotThrow(() => agentListingVisibleSql(viewer, 'listing_row'))
})
