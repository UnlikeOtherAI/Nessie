import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import { StoredModelTierPlanSchema } from '@nessie/team-admin'
import { Client } from 'pg'

/**
 * The model tiers and residency migration over the pre-migration rows it
 * converts: agents on a simple-choices level, on an effort, and on a person's
 * own model; built-ins' private choices; translation models; the
 * installation's default ladder; and hosting regions.
 *
 * The upgrade-path baseline predates every table this migration reads, so the
 * rows cannot be seeded there. Instead the checked-in SQL runs unchanged inside
 * one transaction, in a schema of its own holding the pre-migration shape of
 * those tables, and the transaction is rolled back: no shared table is touched.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip

const PRE_MIGRATION_SCHEMA = `
  CREATE TYPE "AgentEffort" AS ENUM ('none', 'low', 'medium', 'high', 'xhigh', 'max');
  CREATE TYPE "SettingScope" AS ENUM ('organization', 'team', 'user');
  CREATE TABLE "projects" ("id" UUID PRIMARY KEY, "organization_id" UUID NOT NULL);
  CREATE TABLE "teams" ("id" UUID PRIMARY KEY, "project_id" UUID NOT NULL);
  CREATE TABLE "agents" (
    "id" UUID PRIMARY KEY, "organization_id" UUID, "team_id" UUID, "provider" TEXT, "model" TEXT,
    "effort" "AgentEffort" NOT NULL DEFAULT 'medium', "model_subscription_id" UUID,
    "local_inference_binding_id" UUID
  );
  CREATE TABLE "model_subscription_agent_grants" (
    "id" UUID PRIMARY KEY, "organization_id" UUID NOT NULL, "agent_id" UUID NOT NULL,
    "subscription_id" UUID, "local_inference_binding_id" UUID, "provider" TEXT NOT NULL, "model" TEXT NOT NULL
  );
  CREATE TABLE "comms_translation_policies" ("team_id" UUID PRIMARY KEY, "provider" TEXT, "model" TEXT);
  CREATE TABLE "scoped_settings" (
    "id" UUID PRIMARY KEY, "organization_id" UUID NOT NULL, "scope" "SettingScope" NOT NULL, "team_id" UUID,
    "user_id" UUID, "key" TEXT NOT NULL, "value" JSONB, "locked" BOOLEAN NOT NULL DEFAULT false,
    "updated_by_user_id" UUID NOT NULL, "updated_at" TIMESTAMP(3) NOT NULL
  );
  CREATE TABLE "installation_settings" (
    "key" TEXT PRIMARY KEY, "value" JSONB, "locked" BOOLEAN NOT NULL DEFAULT false,
    "updated_by_user_id" UUID NOT NULL, "created_at" TIMESTAMP(3) NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMP(3) NOT NULL
  );
`

const level = (value: number | string, provider: string, model: string) =>
  ({ label: null, level: value, model, provider })
const ladder = (...tiers: unknown[]) => ({ enabled: true, tiers })

dbTest('the migrations convert agents, private choices, translation, the default ladder, hosting regions and places', async () => {
  const client = new Client({ connectionString: process.env.DATABASE_URL })
  await client.connect()
  const schema = `tier_migration_${randomUUID().replace(/-/gu, '')}`
  try {
    await client.query('BEGIN')
    await client.query(`CREATE SCHEMA "${schema}"`)
    await client.query(`SET LOCAL search_path TO "${schema}"`)
    await client.query(PRE_MIGRATION_SCHEMA)

    const [orgA, orgB, orgC, orgD] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
    const [teamA1, teamA2, teamB1] = [randomUUID(), randomUUID(), randomUUID()]
    const [projectA, projectB] = [randomUUID(), randomUUID()]
    const operator = randomUUID()
    await client.query('INSERT INTO "projects" VALUES ($1, $2), ($3, $4)', [projectA, orgA, projectB, orgB])
    await client.query('INSERT INTO "teams" VALUES ($1, $3), ($2, $3), ($4, $5)',
      [teamA1, teamA2, projectA, teamB1, projectB])

    // The installation's default ladder, with one malformed level.
    await client.query(`INSERT INTO "installation_settings" ("key", "value", "updated_by_user_id", "updated_at")
      VALUES ('inference.modelTiers', $1, $2, now())`, [JSON.stringify({
      creditsPerUsd: 1300, enabled: true, referenceCredits: 5000,
      tiers: [level(2, 'ledger-openai', 'mini'), level(1, 'ledger-openai', 'nano'), level('three', 'x', 'y'), 'junk'],
    }), operator])

    let seq = 0
    const scoped = (organizationId: string, scope: string, teamId: string | null, key: string,
      value: unknown, locked = false, userId: string | null = null) => {
      seq += 1
      return client.query(`INSERT INTO "scoped_settings" ("id", "organization_id", "scope", "team_id", "user_id",
        "key", "value", "locked", "updated_by_user_id", "updated_at")
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now() + make_interval(secs => $10))`, [
        randomUUID(), organizationId, scope, teamId, userId, key,
        value === null ? null : JSON.stringify(value), locked, operator, seq,
      ])
    }
    const TIERS = 'inference.modelTiers'
    await scoped(orgA, 'organization', null, TIERS, ladder(level(4, 'anthropic', 'opus')))
    await scoped(orgA, 'team', teamA1, TIERS, ladder(level(5, 'anthropic', 'sonnet')))
    // An organisation lock: its team's own ladder is ignored.
    await scoped(orgB, 'organization', null, TIERS, ladder(level(3, 'ledger-openai', 'mini')), true)
    await scoped(orgB, 'team', teamB1, TIERS, ladder(level(5, 'ledger-openai', 'mini')))
    // A malformed value sets nothing: the installation's ladder answers.
    await scoped(orgC, 'organization', null, TIERS, 'oops')

    const REGIONS = 'inference.hostingRegions'
    await scoped(orgA, 'organization', null, REGIONS, ['eu', 'us'], true)
    await scoped(orgA, 'team', teamA1, REGIONS, ['eu'])
    await scoped(orgA, 'team', teamA2, REGIONS, ['cn'])
    await scoped(orgA, 'team', teamA2, REGIONS, ['us'])
    await scoped(orgA, 'user', null, REGIONS, ['eu'], false, operator)
    await scoped(orgB, 'organization', null, REGIONS, ['eu', 'us', 'cn'])
    await scoped(orgB, 'team', teamB1, REGIONS, null, true)
    await scoped(orgC, 'organization', null, REGIONS, [])
    await scoped(orgD, 'organization', null, REGIONS, 'not-a-list')

    const agent = async (organizationId: string | null, teamId: string | null, provider: string | null,
      model: string | null, effort = 'medium', extra: { subscription?: string; binding?: string } = {}) => {
      const agentId = randomUUID()
      await client.query(`INSERT INTO "agents" VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, [
        agentId, organizationId, teamId, provider, model, effort, extra.subscription ?? null, extra.binding ?? null,
      ])
      return agentId
    }
    const agents = {
      teamLevel: await agent(orgA, teamA1, 'anthropic', 'sonnet'),
      organisationLevel: await agent(orgA, teamA2, 'anthropic', 'opus'),
      // The team's own ladder is in force and does not name opus: its effort decides.
      notOnTheLadderInForce: await agent(orgA, teamA1, 'anthropic', 'opus', 'high'),
      lockedOrganisation: await agent(orgB, teamB1, 'ledger-openai', 'mini'),
      malformedOrganisation: await agent(orgC, null, 'ledger-openai', 'nano', 'max'),
      global: await agent(null, null, 'ledger-openai', 'mini'),
      modelOnly: await agent(orgD, null, null, 'some-model', 'none'),
      subscription: await agent(orgA, teamA1, 'subscription/codex', 'gpt-5', 'xhigh', { subscription: randomUUID() }),
      local: await agent(orgA, teamA1, 'local/ollama', 'llama', 'none', { binding: randomUUID() }),
      executor: await agent(orgA, teamA1, 'executor/chatgpt', 'gpt-5', 'low', { binding: randomUUID() }),
      unpaired: await agent(orgD, null, null, null, 'max'),
    }

    const grant = async (agentId: string, provider: string, model: string,
      extra: { subscription?: string; binding?: string } = {}) => {
      const grantId = randomUUID()
      await client.query(`INSERT INTO "model_subscription_agent_grants" VALUES ($1, $2, $3, $4, $5, $6, $7)`, [
        grantId, orgA, agentId, extra.subscription ?? null, extra.binding ?? null, provider, model,
      ])
      return grantId
    }
    const grants = {
      ledgerOnLadder: await grant(agents.teamLevel, 'anthropic', 'sonnet'),
      ledgerOffLadder: await grant(agents.teamLevel, 'ledger-openai', 'retired'),
      subscription: await grant(agents.teamLevel, 'subscription/codex', 'gpt-5', { subscription: randomUUID() }),
      local: await grant(agents.teamLevel, 'local/ollama', 'llama', { binding: randomUUID() }),
    }

    await client.query(`INSERT INTO "comms_translation_policies" VALUES
      ($1, 'anthropic', 'sonnet'), ($2, NULL, NULL), ($3, 'ledger-openai', 'unknown')`, [teamA1, teamA2, teamB1])

    const migration = await readFile(new URL(
      '../prisma/historical-test-fixtures/20261110090000_model_tiers_and_residency/migration.sql', import.meta.url,
    ), 'utf8')
    await client.query(migration)

    // a/b. Agents.
    const { rows: agentRows } = await client.query<{ id: string; model: string | null; model_tier: string;
      provider: string | null }>('SELECT "id", "provider", "model", "model_tier" FROM "agents"')
    const agentById = new Map(agentRows.map((row) => [row.id, row]))
    const expectAgent = (agentId: string, tier: string, pair: [string, string] | null) => {
      const row = agentById.get(agentId)!
      assert.equal(row.model_tier, tier)
      assert.deepEqual(row.provider === null && row.model === null ? null : [row.provider, row.model], pair)
    }
    expectAgent(agents.teamLevel, 'max', null)
    expectAgent(agents.organisationLevel, 'xhigh', null)
    expectAgent(agents.notOnTheLadderInForce, 'high', null)
    expectAgent(agents.lockedOrganisation, 'high', null)
    expectAgent(agents.malformedOrganisation, 'low', null)
    expectAgent(agents.global, 'medium', null)
    expectAgent(agents.modelOnly, 'low', null)
    expectAgent(agents.subscription, 'xhigh', ['subscription/codex', 'gpt-5'])
    expectAgent(agents.local, 'low', ['local/ollama', 'llama'])
    expectAgent(agents.executor, 'low', ['executor/chatgpt', 'gpt-5'])
    expectAgent(agents.unpaired, 'max', null)

    // c. Private choices.
    const { rows: grantRows } = await client.query<{ id: string; model: string | null; model_tier: string | null;
      provider: string | null }>('SELECT "id", "provider", "model", "model_tier" FROM "model_subscription_agent_grants"')
    const grantById = new Map(grantRows.map((row) => [row.id, row]))
    assert.deepEqual(grantById.get(grants.ledgerOnLadder), {
      id: grants.ledgerOnLadder, model: null, model_tier: 'max', provider: null,
    })
    assert.equal(grantById.get(grants.ledgerOffLadder)?.model_tier, 'medium')
    assert.equal(grantById.get(grants.subscription)?.model_tier, null)
    assert.equal(grantById.get(grants.subscription)?.provider, 'subscription/codex')
    assert.equal(grantById.get(grants.local)?.model, 'llama')
    // A row is a tier choice or a named model, never both.
    await client.query('SAVEPOINT check_violation')
    await assert.rejects(client.query(`UPDATE "model_subscription_agent_grants" SET "model_tier" = 'low'
      WHERE "id" = $1`, [grants.subscription]), /model_subscription_agent_grants_choice_chk/u)
    await client.query('ROLLBACK TO SAVEPOINT check_violation')

    // d. Translation.
    const { rows: policyRows } = await client.query<{ model: string | null; model_tier: string | null;
      provider: string | null; team_id: string }>('SELECT * FROM "comms_translation_policies"')
    const policyByTeam = new Map(policyRows.map((row) => [row.team_id, row]))
    assert.deepEqual(policyByTeam.get(teamA1), { model: null, model_tier: 'max', provider: null, team_id: teamA1 })
    assert.equal(policyByTeam.get(teamA2)?.model_tier, null)
    assert.equal(policyByTeam.get(teamB1)?.model_tier, 'low')

    // e. The plan, seeded from the installation's ladder with only Anywhere.
    const { rows: installationRows } = await client.query<{ key: string; value: unknown }>(
      'SELECT "key", "value" FROM "installation_settings" ORDER BY "key"')
    assert.deepEqual(installationRows.map((row) => row.key), ['inference.modelTierPlan'])
    const plan = StoredModelTierPlanSchema.parse(installationRows[0]!.value)
    assert.deepEqual(plan, {
      creditsPerUsd: 1300,
      ladders: { global: [
        { effort: 'medium', model: 'nano', provider: 'ledger-openai', tier: 'low' },
        { effort: 'medium', model: 'mini', provider: 'ledger-openai', tier: 'medium' },
      ] },
      referenceCredits: 5000,
    })

    // f/g. Residency rows replace hosting regions; simple-choices rows are gone.
    const { rows: settingRows } = await client.query<{ key: string; locked: boolean; organization_id: string;
      scope: string; team_id: string | null; value: unknown }>(
      'SELECT "key", "organization_id", "scope", "team_id", "value", "locked" FROM "scoped_settings"')
    assert.ok(settingRows.every((row) => row.key === 'inference.residency'))
    const residency = (organizationId: string, teamId: string | null) =>
      settingRows.filter((row) => row.organization_id === organizationId && row.team_id === teamId)
        .map((row) => ({ locked: row.locked, value: row.value }))
    assert.deepEqual(residency(orgA, null), [{ locked: true, value: 'eu_us' }])
    assert.deepEqual(residency(orgA, teamA1), [{ locked: false, value: 'eu' }])
    assert.deepEqual(residency(orgA, teamA2), [{ locked: false, value: 'eu_us' }])
    assert.deepEqual(residency(orgB, null), [{ locked: false, value: 'global' }])
    assert.deepEqual(residency(orgB, teamB1), [{ locked: true, value: null }])
    assert.deepEqual(residency(orgC, null), [{ locked: false, value: 'eu' }])
    assert.deepEqual(residency(orgD, null), [{ locked: false, value: 'global' }])
    assert.equal(settingRows.length, 7, 'the personal and the older duplicate row are gone')

    // h. Places, levels and Thinking: "Europe and United States" becomes European Union only, the
    // organisation's switch (the row's lock) kept as it was; the plan's eu_us ladder is dropped.
    await client.query(`UPDATE "installation_settings"
      SET "value" = jsonb_set("value", '{ladders,eu_us}', '[]'::jsonb) WHERE "key" = 'inference.modelTierPlan'`)
    await client.query(await readFile(new URL(
      '../prisma/historical-test-fixtures/20261117170000_places_levels_thinking/migration.sql', import.meta.url,
    ), 'utf8'))
    const { rows: placeRows } = await client.query<{ locked: boolean; organization_id: string;
      team_id: string | null; value: unknown }>('SELECT "organization_id", "team_id", "value", "locked" FROM "scoped_settings"')
    const place = (organizationId: string, teamId: string | null) =>
      placeRows.filter((row) => row.organization_id === organizationId && row.team_id === teamId)
        .map((row) => ({ locked: row.locked, value: row.value }))
    assert.deepEqual(place(orgA, null), [{ locked: true, value: 'eu' }])
    assert.deepEqual(place(orgA, teamA1), [{ locked: false, value: 'eu' }])
    assert.deepEqual(place(orgA, teamA2), [{ locked: false, value: 'eu' }])
    assert.deepEqual(place(orgB, null), [{ locked: false, value: 'global' }])
    assert.ok(placeRows.every((row) => row.value !== 'eu_us'))
    const { rows: [planAfter] } = await client.query<{ value: { ladders: Record<string, unknown> } }>(
      `SELECT "value" FROM "installation_settings" WHERE "key" = 'inference.modelTierPlan'`)
    assert.deepEqual(Object.keys(planAfter!.value.ladders), ['global'])
    const { rows: thinking } = await client.query<{ thinking: string | null }>('SELECT "thinking" FROM "agents"')
    assert.ok(thinking.length > 0 && thinking.every((row) => row.thinking === null), 'every agent starts on Standard')
  } finally {
    await client.query('ROLLBACK')
    await client.end()
  }
})
