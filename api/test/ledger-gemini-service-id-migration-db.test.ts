import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { Client } from 'pg'

/**
 * Ledger retired `gemini-openai`; its OpenAI-compatible wire is now served by
 * `gemini`. Every live selector moves to the new id, history keeps the old one,
 * and a decision already recorded under `gemini` is merged rather than lost.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip

const MIGRATION = new URL(
  '../prisma/historical-test-fixtures/20261011235000_ledger_gemini_service_id/migration.sql', import.meta.url,
)

const OLD = 'gemini-openai'
const NEW = 'gemini'
const earlier = new Date('2026-10-01T00:00:00Z')
const later = new Date('2026-10-11T00:00:00Z')

// Temporary tables shadow the real schema for this connection only, so the
// checked-in migration runs unchanged and no shared fixture is touched.
const SHADOW_TABLES = `
  CREATE TEMP TABLE agents (id uuid PRIMARY KEY, provider text);
  CREATE TEMP TABLE model_subscription_agent_grants (id uuid PRIMARY KEY, provider text);
  CREATE TEMP TABLE budgets (id uuid PRIMARY KEY, degrade_provider text);
  CREATE TEMP TABLE runs (id uuid PRIMARY KEY, outcome_model_provider text);
  CREATE TEMP TABLE token_ledger_events (id uuid PRIMARY KEY, provider text);
  CREATE TEMP TABLE team_inference_model_availability (id uuid PRIMARY KEY, team_id uuid, provider text,
    model text, enabled boolean, updated_by_actor_id text, updated_at timestamp);
  CREATE UNIQUE INDEX ON team_inference_model_availability (team_id, provider, model);
  CREATE TEMP TABLE inference_providers (id uuid PRIMARY KEY, organization_id uuid, provider_key text,
    created_at timestamp);
  CREATE TEMP TABLE inference_models (id uuid PRIMARY KEY, organization_id uuid, provider_id uuid, model text,
    enabled boolean, updated_by_actor_id text, updated_at timestamp);
  CREATE UNIQUE INDEX ON inference_models (provider_id, model);
  CREATE TEMP TABLE installation_settings (key text PRIMARY KEY, value jsonb);
  CREATE TEMP TABLE scoped_settings (id uuid PRIMARY KEY, key text, value jsonb);
  CREATE TEMP TABLE inference_routing_profiles (id uuid PRIMARY KEY, route_graph_json jsonb);
  CREATE TEMP TABLE inference_routing_profile_revisions (id uuid PRIMARY KEY, snapshot jsonb);
  CREATE TEMP TABLE agent_delegations (id uuid PRIMARY KEY, worker_assignment jsonb);
  CREATE TEMP TABLE task_sets (id uuid PRIMARY KEY, processor jsonb, processor_pin jsonb);
  CREATE TEMP TABLE model_pricing_profiles (id uuid PRIMARY KEY, organization_id uuid, provider text,
    model_pattern text, currency text, source text, input_per_million numeric, output_per_million numeric,
    cached_input_per_million numeric, cached_output_per_million numeric, cache_read_per_million numeric,
    cache_write_per_million numeric, effective_from timestamp, effective_to timestamp, created_at timestamp,
    updated_at timestamp);
`

const tiers = (provider: string) => ({
  enabled: true,
  tiers: [
    { level: 1, label: null, provider: 'deepseek', model: 'deepseek-v4-flash' },
    { level: 3, label: 'Standard', provider, model: 'gemini-3.1-flash-lite' },
  ],
})

const stages = (provider: string) => [
  { id: 'primary', role: 'executor', provider, model: 'gemini-3.1-pro-preview', userVisible: true },
  { id: 'fallback', role: 'executor', provider: 'openrouter', model: 'meta/muse-spark-1.3' },
]

type Client_ = InstanceType<typeof Client>

const value = async <T>(client: Client_, sql: string, params: unknown[] = []): Promise<T> =>
  (await client.query(sql, params)).rows[0]?.value as T

dbTest('gemini-openai selectors move to gemini; history and other providers stay put', async () => {
  const client = new Client({ connectionString: process.env.DATABASE_URL })
  await client.connect()
  try {
    await client.query('BEGIN')
    await client.query(SHADOW_TABLES)

    const agentOld = randomUUID()
    const agentOther = randomUUID()
    await client.query('INSERT INTO agents VALUES ($1,$2),($3,$4)', [agentOld, OLD, agentOther, 'openrouter'])
    await client.query('INSERT INTO model_subscription_agent_grants VALUES ($1,$2)', [randomUUID(), OLD])
    await client.query('INSERT INTO budgets VALUES ($1,$2)', [randomUUID(), OLD])
    await client.query('INSERT INTO runs VALUES ($1,$2)', [randomUUID(), OLD])
    const spent = randomUUID()
    await client.query('INSERT INTO token_ledger_events VALUES ($1,$2)', [spent, OLD])

    await client.query('INSERT INTO installation_settings VALUES ($1,$2)', ['inference.modelTiers', tiers(OLD)])
    await client.query('INSERT INTO scoped_settings VALUES ($1,$2,$3),($4,$5,$6)', [
      randomUUID(), 'inference.modelTiers', tiers(OLD),
      randomUUID(), 'inference.hostingRegions', JSON.stringify({ provider: OLD }),
    ])
    await client.query('INSERT INTO inference_routing_profiles VALUES ($1,$2)',
      [randomUUID(), { stages: stages(OLD) }])
    await client.query('INSERT INTO inference_routing_profile_revisions VALUES ($1,$2)',
      [randomUUID(), { label: 'Pro', routeGraph: { stages: stages(OLD) } }])
    await client.query('INSERT INTO agent_delegations VALUES ($1,$2),($3,$4)', [
      randomUUID(), { version: 1, model: { lane: 'cloud', provider: OLD, model: 'gemini-3.1-pro-preview' } },
      randomUUID(), { version: 1, model: { lane: 'subscription', provider: OLD, model: 'x' } },
    ])
    const processor = { provider: OLD, model: 'gemini-3.1-flash-lite' }
    await client.query('INSERT INTO task_sets VALUES ($1,$2,$3)',
      [randomUUID(), processor, { kind: 'ledger', ...processor }])

    await client.query(await readFile(MIGRATION, 'utf8'))

    for (const [table, column] of [
      ['agents', 'provider'], ['model_subscription_agent_grants', 'provider'],
      ['budgets', 'degrade_provider'], ['runs', 'outcome_model_provider'],
    ] as const) {
      const { rows } = await client.query(`SELECT count(*)::int AS n FROM ${table} WHERE ${column} = $1`, [OLD])
      assert.equal(rows[0].n, 0, `${table}.${column} still names ${OLD}`)
    }
    assert.equal(await value(client, 'SELECT provider AS value FROM agents WHERE id = $1', [agentOld]), NEW)
    assert.equal(await value(client, 'SELECT provider AS value FROM agents WHERE id = $1', [agentOther]), 'openrouter')
    assert.equal(await value(client, 'SELECT provider AS value FROM token_ledger_events WHERE id = $1', [spent]), OLD,
      'spend history keeps the id it was recorded under')

    assert.deepEqual(await value(client, 'SELECT value FROM installation_settings'), tiers(NEW))
    assert.deepEqual(
      await value(client, `SELECT value FROM scoped_settings WHERE key = 'inference.modelTiers'`), tiers(NEW))
    assert.deepEqual(
      await value(client, `SELECT value FROM scoped_settings WHERE key = 'inference.hostingRegions'`),
      { provider: OLD }, 'only the model-tier setting is rewritten')
    assert.deepEqual(await value(client, 'SELECT route_graph_json AS value FROM inference_routing_profiles'),
      { stages: stages(NEW) })
    assert.deepEqual(await value(client, 'SELECT snapshot AS value FROM inference_routing_profile_revisions'),
      { label: 'Pro', routeGraph: { stages: stages(NEW) } })

    const { rows: delegations } = await client.query<{ lane: string; provider: string }>(
      `SELECT worker_assignment->'model'->>'lane' AS lane, worker_assignment->'model'->>'provider' AS provider
         FROM agent_delegations ORDER BY lane`)
    assert.deepEqual(delegations.map((row) => [row.lane, row.provider]), [['cloud', NEW], ['subscription', OLD]])

    const { rows: [set] } = await client.query('SELECT processor, processor_pin FROM task_sets')
    assert.deepEqual(set.processor, { ...processor, provider: NEW })
    assert.deepEqual(set.processor_pin, { kind: 'ledger', ...processor, provider: NEW },
      'processor and pin still match, so the set is not blocked as rebound')
  } finally {
    await client.query('ROLLBACK')
    await client.end()
  }
})

dbTest('availability already decided under gemini is merged, the more recent decision standing', async () => {
  const client = new Client({ connectionString: process.env.DATABASE_URL })
  await client.connect()
  try {
    await client.query('BEGIN')
    await client.query(SHADOW_TABLES)

    // Team availability: one model decided under both ids, one only under the old.
    const team = randomUUID()
    await client.query(`INSERT INTO team_inference_model_availability VALUES
      ($1,$2,$3,'pro',false,'old-actor',$4), ($5,$2,$6,'pro',true,'new-actor',$7),
      ($8,$2,$3,'lite',true,'old-actor',$4), ($9,$2,$3,'flash',true,'old-actor',$7),
      ($10,$2,$6,'flash',false,'new-actor',$4)`,
    [randomUUID(), team, OLD, earlier, randomUUID(), NEW, later, randomUUID(), randomUUID(), randomUUID()])

    // Organisation A has only a gemini-openai container: it is renamed.
    const orgA = randomUUID()
    const containerA = randomUUID()
    await client.query('INSERT INTO inference_providers VALUES ($1,$2,$3,$4)', [containerA, orgA, OLD, earlier])
    await client.query(`INSERT INTO inference_models VALUES ($1,$2,$3,'pro',false,'a',$4)`,
      [randomUUID(), orgA, containerA, earlier])

    // Organisation B already has a gemini container: the models move into it.
    const orgB = randomUUID()
    const oldB = randomUUID()
    const newB = randomUUID()
    await client.query('INSERT INTO inference_providers VALUES ($1,$2,$3,$4),($5,$2,$6,$7)',
      [oldB, orgB, OLD, earlier, newB, NEW, later])
    const movedModel = randomUUID()
    await client.query(`INSERT INTO inference_models VALUES
      ($1,$2,$3,'lite',false,'old',$4), ($5,$2,$3,'pro',false,'old',$6), ($7,$2,$8,'pro',true,'new',$4),
      ($9,$2,$3,'flash',true,'old',$4), ($10,$2,$8,'flash',false,'new',$6)`,
    [movedModel, orgB, oldB, earlier, randomUUID(), later, randomUUID(), newB, randomUUID(), randomUUID()])

    // Pricing: an owner's price for the old id replaces the published estimate.
    const orgC = randomUUID()
    const ownerPrice = randomUUID()
    const published = randomUUID()
    await client.query(`INSERT INTO model_pricing_profiles VALUES
      ($1,$2,$3,'pro','USD','manual',2,8,0.5,NULL,0.5,NULL,$4,NULL,$4,$4),
      ($5,$2,$6,'pro','USD','provider-default',1.25,10,0.3,NULL,0.3,NULL,$7,NULL,$7,$7),
      ($8,$2,$3,'lite','USD','provider-default',0.1,0.4,NULL,NULL,NULL,NULL,$4,NULL,$4,$4)`,
    [ownerPrice, orgC, OLD, earlier, published, NEW, later, randomUUID()])

    await client.query(await readFile(MIGRATION, 'utf8'))

    const { rows: teamRows } = await client.query<{ provider: string; model: string; enabled: boolean }>(
      'SELECT provider, model, enabled FROM team_inference_model_availability ORDER BY model')
    assert.deepEqual(teamRows.map((row) => [row.provider, row.model, row.enabled]), [
      [NEW, 'flash', true], [NEW, 'lite', true], [NEW, 'pro', true],
    ])

    assert.equal(await value(client, 'SELECT provider_key AS value FROM inference_providers WHERE id = $1',
      [containerA]), NEW)
    assert.equal(await value(client, 'SELECT provider_key AS value FROM inference_providers WHERE id = $1',
      [oldB]), OLD, 'a second gemini container is never created')
    const { rows: modelsB } = await client.query<{ provider_id: string; model: string; enabled: boolean }>(
      'SELECT provider_id, model, enabled FROM inference_models WHERE organization_id = $1 ORDER BY model, provider_id',
      [orgB])
    const onNew = modelsB.filter((row) => row.provider_id === newB)
    // flash: the gemini decision is newer and stands; pro: the gemini-openai one is newer and wins.
    assert.deepEqual(onNew.map((row) => [row.model, row.enabled]), [['flash', false], ['lite', false], ['pro', false]])
    assert.equal(modelsB.filter((row) => row.provider_id === oldB).length, 2, 'colliding rows stay behind')
    assert.equal(modelsB.find((row) => row.model === 'lite')?.provider_id, newB)

    const { rows: prices } = await client.query<{
      provider: string; model_pattern: string; source: string; input: string; open: boolean
    }>(`SELECT provider, model_pattern, source, input_per_million::text AS input, effective_to IS NULL AS open
          FROM model_pricing_profiles ORDER BY provider, model_pattern, source`)
    assert.deepEqual(prices.map((row) => [row.provider, row.model_pattern, row.source, row.input, row.open]), [
      [NEW, 'pro', 'manual', '2', true],
      [NEW, 'pro', 'provider-default', '1.25', false],
      [OLD, 'lite', 'provider-default', '0.1', true],
      [OLD, 'pro', 'manual', '2', true],
    ])
  } finally {
    await client.query('ROLLBACK')
    await client.end()
  }
})
