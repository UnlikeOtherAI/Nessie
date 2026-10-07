import assert from 'node:assert/strict'
import test from 'node:test'

import type { ModelTier } from '@nessie/schemas'

import { composeModelTierCascade, resolveModelTierCascade } from '../src/model-tiers-cascade.js'
import { resolveEffectiveModelTiers } from '../src/model-tiers.js'

/**
 * The installation → organisation → team walk over every combination of rows
 * and both locks, and what the effective read makes of it: the ladder in
 * force whether or not the picker is restricted to it.
 *
 * The fake honours the walk's `where`: an organisation-level read (no team)
 * asks for the organisation row only, and returns only that.
 */

const tier = (level: number, model: string, label: string | null = null): ModelTier => ({
  label,
  level,
  model,
  provider: 'ledger-openai',
})

type Row = { locked?: boolean; value: unknown }
type Rows = { installation?: Row; organization?: Row; team?: Row }

const fakePrisma = (rows: Rows) => ({
  installationSetting: {
    findUnique: async (args: { where: { key: string } }) => {
      assert.equal(args.where.key, 'inference.modelTiers')
      return rows.installation
        ? { locked: rows.installation.locked ?? false, value: rows.installation.value }
        : null
    },
  },
  scopedSetting: {
    findMany: async (args: { where: { OR: Array<{ scope: string; teamId?: string }> } }) => {
      const scopes = new Set(args.where.OR.map((clause) => clause.scope))
      return (['organization', 'team'] as const)
        .filter((scope) => scopes.has(scope) && rows[scope])
        .map((scope) => ({
          key: 'inference.modelTiers',
          locked: rows[scope]?.locked ?? false,
          scope,
          updatedAt: new Date(1_000),
          value: rows[scope]?.value ?? null,
        }))
    },
  },
})

const atTeam = { organizationId: 'org-1', teamId: 'team-1' }
const atOrganization = { organizationId: 'org-1', teamId: null }

const INSTALLATION = { creditsPerUsd: null, enabled: false, referenceCredits: 1000, tiers: [tier(1, 'gpt-5-nano')] }
/** The installation's ladder as an organisation or a team reads it. */
const INSTALLATION_PROJECTED = { enabled: false, tiers: [tier(1, 'gpt-5-nano')] }
const ORGANIZATION = { enabled: true, tiers: [tier(2, 'gpt-5-mini')] }
const TEAM = { enabled: true, tiers: [tier(3, 'gpt-5')] }

const resolvedAt = async (rows: Rows, target: typeof atTeam | typeof atOrganization = atTeam) =>
  (await resolveModelTierCascade(fakePrisma(rows) as never, target)).resolved

const modelsOf = (value: { tiers: ModelTier[] } | null) => value?.tiers.map((entry) => entry.model) ?? null

test('every combination of installation, organisation and team rows: the most specific wins', async () => {
  const cases: Array<[Rows, string | null, string[] | null]> = [
    [{}, null, null],
    [{ installation: { value: INSTALLATION } }, 'installation', ['gpt-5-nano']],
    [{ organization: { value: ORGANIZATION } }, 'organization', ['gpt-5-mini']],
    [{ team: { value: TEAM } }, 'team', ['gpt-5']],
    [{ installation: { value: INSTALLATION }, organization: { value: ORGANIZATION } }, 'organization', ['gpt-5-mini']],
    [{ installation: { value: INSTALLATION }, team: { value: TEAM } }, 'team', ['gpt-5']],
    [{ organization: { value: ORGANIZATION }, team: { value: TEAM } }, 'team', ['gpt-5']],
    [
      { installation: { value: INSTALLATION }, organization: { value: ORGANIZATION }, team: { value: TEAM } },
      'team',
      ['gpt-5'],
    ],
  ]
  for (const [rows, setAtScope, models] of cases) {
    const resolved = await resolvedAt(rows)
    const label = JSON.stringify(Object.keys(rows))
    assert.equal(resolved.setAtScope, setAtScope, label)
    assert.deepEqual(modelsOf(resolved.value), models, label)
    assert.equal(resolved.lockedAtScope, null, label)
  }
})

test('an organisation reads past any team row: its own, else the installation’s', async () => {
  const rows = { installation: { value: INSTALLATION }, team: { value: TEAM } }
  assert.equal((await resolvedAt(rows, atOrganization)).setAtScope, 'installation')
  assert.equal((await resolvedAt({ ...rows, organization: { value: ORGANIZATION } }, atOrganization)).setAtScope,
    'organization')
})

test('a cleared row is no row: the walk passes through it to the installation', async () => {
  const resolved = await resolvedAt({
    installation: { value: INSTALLATION },
    organization: { value: null },
    team: { value: null },
  })
  assert.deepEqual(resolved, { lockedAtScope: null, setAtScope: 'installation', value: INSTALLATION_PROJECTED })
})

test('an installation lock is the answer for everybody; the rows below it are ignored, not deleted', async () => {
  const rows = {
    installation: { locked: true, value: INSTALLATION },
    organization: { locked: true, value: ORGANIZATION },
    team: { value: TEAM },
  }
  for (const target of [atTeam, atOrganization]) {
    // Projected: nothing installation-only appears in an organisation's or a team's answer.
    assert.deepEqual(await resolvedAt(rows, target), {
      lockedAtScope: 'installation', setAtScope: 'installation', value: INSTALLATION_PROJECTED,
    })
  }
  // Unlocked again, the rows below answer as they did.
  assert.equal((await resolvedAt({ ...rows, installation: { value: INSTALLATION } })).setAtScope, 'organization')
})

test('an installation lock with no value pins no ladder at all', async () => {
  assert.deepEqual(await resolvedAt({
    installation: { locked: true, value: null },
    organization: { value: ORGANIZATION },
  }), { lockedAtScope: 'installation', setAtScope: null, value: null })
})

test('an organisation lock ends a team’s walk at the organisation’s resolved value', async () => {
  assert.deepEqual(await resolvedAt({
    installation: { value: INSTALLATION },
    organization: { locked: true, value: ORGANIZATION },
    team: { value: TEAM },
  }), { lockedAtScope: 'organization', setAtScope: 'organization', value: ORGANIZATION })

  // A lock that carries no value pins whatever resolved above it: the installation's.
  assert.deepEqual(await resolvedAt({
    installation: { value: INSTALLATION },
    organization: { locked: true, value: null },
    team: { value: TEAM },
  }), { lockedAtScope: 'organization', setAtScope: 'installation', value: INSTALLATION_PROJECTED })
})

test('a fresh organisation uses the installation’s defaults as its ladder, switched off or on', async () => {
  const installation = {
    creditsPerUsd: null,
    enabled: false,
    referenceCredits: 2500,
    tiers: [tier(3, 'gpt-5'), tier(1, 'gpt-5-nano')],
  }
  // No conversion, so no price is read and no level has an estimate.
  const noPrices = async () => assert.fail('no price is read without a conversion')
  assert.deepEqual(await resolveEffectiveModelTiers(fakePrisma({ installation: { value: installation } }) as never,
    atTeam, noPrices), {
    // Off: the picker is not restricted, but Simple setup still has the ladder.
    enabled: false,
    ladder: [{ ...tier(1, 'gpt-5-nano'), estimate: null }, { ...tier(3, 'gpt-5'), estimate: null }],
    referenceCredits: null,
    tiers: [],
  })
  const on = await resolveEffectiveModelTiers(fakePrisma({
    installation: { value: { ...installation, enabled: true } },
  }) as never, atOrganization, noPrices)
  assert.equal(on.enabled, true)
  assert.deepEqual(on.tiers, [tier(1, 'gpt-5-nano'), tier(3, 'gpt-5')])
})

test('an installation value with no levels is not a ladder, locked or not', async () => {
  const bare = { creditsPerUsd: 1300, enabled: false, referenceCredits: 10_000, tiers: [] }
  assert.deepEqual(await resolvedAt({ installation: { value: bare } }),
    { lockedAtScope: null, setAtScope: null, value: null })
  assert.deepEqual(await resolvedAt({ installation: { value: bare }, organization: { value: ORGANIZATION } }),
    { lockedAtScope: null, setAtScope: 'organization', value: ORGANIZATION })
  assert.deepEqual(await resolvedAt({ installation: { locked: true, value: bare }, organization: { value: ORGANIZATION } }),
    { lockedAtScope: 'installation', setAtScope: null, value: null })
})

test('the walk is pure over a lower row left from before a lock', () => {
  const scoped = { key: 'inference.modelTiers', lockedAtScope: null, setAtScope: 'team' as const, value: TEAM }
  assert.equal(composeModelTierCascade({ locked: false, value: INSTALLATION }, scoped).setAtScope, 'team')
  assert.equal(composeModelTierCascade({ locked: true, value: INSTALLATION }, scoped).setAtScope, 'installation')
  assert.throws(() => composeModelTierCascade(null, { ...scoped, setAtScope: 'user' }), /no personal level/)
})
