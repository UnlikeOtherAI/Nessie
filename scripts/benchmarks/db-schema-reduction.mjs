import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { withPermissionDatabase } from '../agent-permissions/suite-database.mjs'

// Both databases come from the same populated snapshot in the same disposable
// PostgreSQL instance. No external DATABASE_URL or Git checkout is used.
const migrations = new URL('../../api/prisma/migrations/', import.meta.url)
const cutover = '20261212210000_reduce_counters_and_sender_rules'
const sequence = '20261212211000_use_push_registration_sequence'
const migration = (name) => readFileSync(new URL(name + '/migration.sql', migrations), 'utf8')
const mailbox = '11111111-1111-4111-8111-111111111111'
const seed = `
DO $$
DECLARE
  org uuid := gen_random_uuid();
  project uuid := gen_random_uuid();
  team uuid := gen_random_uuid();
  agent uuid := gen_random_uuid();
  channel uuid := gen_random_uuid();
BEGIN
  INSERT INTO organizations (id,name,updated_at) VALUES (org,'Bench',now());
  INSERT INTO projects (id,name,organization_id,updated_at) VALUES (project,'Bench',org,now());
  INSERT INTO teams (id,name,project_id,updated_at) VALUES (team,'Bench',project,now());
  UPDATE projects SET team_id = team WHERE id = project;
  INSERT INTO agents (id,name,organization_id,team_id,project_id,updated_at)
    VALUES (agent,'Bench',org,team,project,now());
  INSERT INTO channels (id,label,organization_id,team_id,project_id,slug,updated_at)
    VALUES (channel,'Inbox',org,team,project,'bench-inbox',now());
  INSERT INTO agent_mailboxes (id,organization_id,team_id,agent_id,channel_id,address,updated_at)
    VALUES ('${mailbox}',org,team,agent,channel,'inbox@example.test',now());
END $$;
UPDATE push_registration_generations SET value=9007199254740993 WHERE id=1;
INSERT INTO knowledge_change_journal_floor VALUES (1,4242,'2025-01-01');
INSERT INTO email_trusted_senders
  SELECT '${mailbox}', 'person' || n || '@example.test', '2025-02-01'
  FROM generate_series(1,5000) n;
INSERT INTO email_blocked_senders
  SELECT '${mailbox}', 'person' || n || '@example.test', '2025-03-01'
  FROM generate_series(5000,10000) n;
ANALYZE email_blocked_senders;
ANALYZE email_trusted_senders;
`

const catalog = `
SELECT json_build_object(
  'version',current_setting('server_version'),
  'tables',(SELECT count(*) FROM pg_tables WHERE schemaname='public'),
  'indexes',(SELECT count(*) FROM pg_indexes WHERE schemaname='public'),
  'enums',(SELECT count(*) FROM pg_type WHERE typnamespace='public'::regnamespace AND typtype='e'),
  'triggers',(SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal
    AND tgrelid IN (SELECT oid FROM pg_class WHERE relnamespace='public'::regnamespace))
);`

// The three index probes copy the real tables and indexes, without constructing
// full document, plan and voice session graphs. They measure the index access
// paths only. The sender and counter probes exercise the migrated rows directly.
const indexFixtures = `
CREATE TEMP TABLE pages (LIKE knowledge_pages INCLUDING INDEXES INCLUDING DEFAULTS);
CREATE TEMP TABLE steps (LIKE plan_steps INCLUDING INDEXES INCLUDING DEFAULTS);
CREATE TEMP TABLE batches (LIKE voice_transcript_batches INCLUDING INDEXES INCLUDING DEFAULTS);
INSERT INTO pages (space_id, title, published_version_id, organization_id, project_id, created_by, updated_at)
  SELECT gen_random_uuid(), 'Bench', md5(n::text)::uuid, gen_random_uuid(), gen_random_uuid(), 'test', now()
  FROM generate_series(1,10000) n;
INSERT INTO steps (id,plan_id,type,title,sequence,updated_at)
  SELECT gen_random_uuid(), '${mailbox}', 'test','Bench',n,now() FROM generate_series(1,10000) n;
INSERT INTO batches (voice_session_id,batch_number,lines)
  SELECT '${mailbox}',n,'[]' FROM generate_series(1,10000) n;
ANALYZE pages;
ANALYZE steps;
ANALYZE batches;
`

const probes = {
  push: [
    'INSERT INTO push_registration_generations VALUES (1,1) ON CONFLICT(id) DO UPDATE SET value=push_registration_generations.value+1 RETURNING value INTO result;',
    "SELECT nextval('push_registration_generation') INTO result;",
  ],
  floor_read: ['SELECT floor_seq INTO result FROM knowledge_change_journal_floor WHERE id=1;'],
  floor_raise: [
    `INSERT INTO knowledge_change_journal_floor VALUES (1,i+4242,now()) ON CONFLICT(id) DO UPDATE
      SET floor_seq=greatest(knowledge_change_journal_floor.floor_seq,excluded.floor_seq),updated_at=now()
      RETURNING floor_seq INTO result;`,
  ],
  sender_match: [
    `PERFORM count(*) FROM email_trusted_senders WHERE mailbox_id=box AND address=ANY(candidates);
     PERFORM count(*) FROM email_blocked_senders WHERE mailbox_id=box AND address=ANY(candidates);`,
    'PERFORM blocked FROM email_sender_rules WHERE mailbox_id=box AND address=ANY(candidates);',
  ],
  sender_list: [
    `PERFORM address FROM email_trusted_senders WHERE mailbox_id=box;
     PERFORM address FROM email_blocked_senders WHERE mailbox_id=box;`,
    `PERFORM string_agg(address,chr(10)) FILTER (WHERE NOT blocked),
             string_agg(address,chr(10)) FILTER (WHERE blocked)
       FROM email_sender_rules WHERE mailbox_id=box;`,
  ],
  sender_move: [
    `DELETE FROM email_trusted_senders WHERE mailbox_id=box AND address=sender;
     INSERT INTO email_blocked_senders(mailbox_id,address) VALUES(box,sender) ON CONFLICT DO NOTHING;`,
    `INSERT INTO email_sender_rules(mailbox_id,address,blocked) VALUES(box,sender,true)
      ON CONFLICT(mailbox_id,address) DO UPDATE SET blocked=true;`,
  ],
  published_version: ['PERFORM id FROM pages WHERE published_version_id=version_id;'],
  plan_step: ['PERFORM id FROM steps WHERE plan_id=box AND sequence=i;'],
  voice_batch: ['PERFORM id FROM batches WHERE voice_session_id=box AND batch_number=i;'],
}

function measure(which) {
  return `BEGIN;
    ${indexFixtures}
    CREATE TEMP TABLE samples (probe text, us double precision);
    DO $$
    DECLARE
      box uuid := '${mailbox}';
      started timestamptz;
      elapsed double precision;
      result bigint;
      sender text;
      candidates text[];
      version_id uuid;
    BEGIN
      ${Object.entries(probes).map(([name, statements]) => `
        FOR i IN 1..600 LOOP
          sender := 'person' || i || '@example.test';
          candidates := ARRAY[sender,'@example.test'];
          version_id := md5(i::text)::uuid;
          started := clock_timestamp();
          ${statements[which] ?? statements[0]}
          elapsed := extract(epoch FROM clock_timestamp()-started)*1000000;
          IF i>100 THEN
            INSERT INTO samples VALUES ('${name}',elapsed);
          END IF;
        END LOOP;`).join('\n')}
    END $$;
    SELECT json_object_agg(probe, latency) FROM (
      SELECT probe, percentile_cont(ARRAY[0.5,0.95,0.99]) WITHIN GROUP (ORDER BY us) AS latency
      FROM samples GROUP BY probe
    ) p;
    ROLLBACK;`
}

// psql times the result transfer too. The old client used two requests in
// parallel. Report the slower of each pair, excluding any extra contention.
function listTransfer(query, side) {
  const statements = side ? [
    `SELECT string_agg(address,chr(10)) FILTER (WHERE NOT blocked),
            string_agg(address,chr(10)) FILTER (WHERE blocked)
     FROM email_sender_rules WHERE mailbox_id='${mailbox}';`,
  ] : ['email_trusted_senders', 'email_blocked_senders'].map((table) =>
    `SELECT address FROM ${table} WHERE mailbox_id='${mailbox}';`)
  // psql runs inside the Linux PostgreSQL container on every host.
  const output = query('\\o /dev/null\n\\timing on\n' + (statements.join('\n') + '\n').repeat(60))
  const times = Array.from(output.matchAll(/Time: ([\d.]+) ms/g), (m) => Number(m[1]) * 1000)
  assert.equal(times.length, statements.length * 60)
  const samples = []
  for (let i = 10 * statements.length; i < times.length; i += statements.length) {
    samples.push(Math.max(...times.slice(i, i + statements.length)))
  }
  samples.sort((a, b) => a - b)
  return [samples[24], samples[47], samples[49]]
}

// Run with --prisma after the API client and team-admin package have built.
// Compare the two parallel legacy reads with the actual route's list function,
// including Prisma decoding and the same code-point sort on both sides.
async function clientLists(url) {
  const { PrismaClient } = createRequire(new URL('../../api/package.json', import.meta.url))('@prisma/client')
  const { listMailboxSenders } = await import('../../packages/team-admin/dist/index.js')
  const clients = ['legacy', 'reduced'].map((db) => new PrismaClient({ datasourceUrl: url(db) }))
  async function read(side) {
    if (side) return listMailboxSenders(clients[1], mailbox)
    const [allowed, blocked] = await Promise.all([
      clients[0].$queryRaw`SELECT address FROM email_trusted_senders WHERE mailbox_id = ${mailbox}::uuid`,
      clients[0].$queryRaw`SELECT address FROM email_blocked_senders WHERE mailbox_id = ${mailbox}::uuid`,
    ])
    return { allowed: allowed.map((r) => r.address).sort(), blocked: blocked.map((r) => r.address).sort() }
  }
  try {
    const expected = await read(0)
    expected.allowed = expected.allowed.filter((a) => a !== 'person5000@example.test')
    assert.deepEqual(await read(1), expected)
    const samples = [[], []]
    for (let i = 0; i < 120; i++) {
      for (const side of i % 2 ? [1, 0] : [0, 1]) {
        const start = performance.now()
        await read(side)
        if (i >= 20) samples[side].push((performance.now() - start) * 1000)
      }
    }
    console.log('Prisma sender lists, 100 pairs, p50/p95/p99 in microseconds', samples.map((times) => {
      times.sort((a, b) => a - b)
      return [49, 94, 98].map((i) => Math.round(times[i]))
    }))
  } finally {
    await Promise.all(clients.map((client) => client.$disconnect()))
  }
}

function verifyFreshInstall(query) {
  // Only row existence matters to the two guards. Shadow each empty table
  // for one psql session without seeding unrelated run and document graphs.
  for (const table of ['budget_reservations', 'personal_agent_core_overlays']) {
    assert.throws(() => query(`CREATE TEMP TABLE ${table} AS SELECT 1 AS id;
      ${migration(cutover)}`), new RegExp('Historical ' + table))
  }
  query(migration(cutover))
  query(migration(sequence))
  assert.equal(query("SELECT nextval('push_registration_generation')"), '1')
  assert.equal(query('SELECT count(*) FROM knowledge_change_journal_floor'), '0')
}

function verify(query) {
  assert.equal(query("SELECT nextval('push_registration_generation')"), '9007199254740994')
  assert.equal(query("SELECT floor_seq FROM knowledge_change_journal_floor WHERE id=1 AND updated_at='2025-01-01'"), '4242')
  assert.equal(query(`BEGIN;
    INSERT INTO knowledge_change_journal_floor VALUES (1,12,now()) ON CONFLICT(id) DO UPDATE
      SET floor_seq=greatest(knowledge_change_journal_floor.floor_seq,excluded.floor_seq)
      RETURNING floor_seq;
    ROLLBACK;`), '4242')
  assert.equal(query('SELECT count(*) FROM email_sender_rules'), '10000')
  assert.equal(query('SELECT count(*) FROM email_sender_rules WHERE blocked'), '5001')
  assert.equal(query(`SELECT blocked FROM email_sender_rules
    WHERE address='person5000@example.test' AND created_at='2025-03-01'`), 't')
  assert.equal(query(`SELECT count(*) FROM pg_index WHERE indisunique AND indisvalid AND indexrelid IN
    ('knowledge_pages_published_version_id_key'::regclass,'plan_steps_plan_id_sequence_key'::regclass,
     'voice_transcript_batches_voice_session_id_batch_number_key'::regclass)`), '3')
  assert.equal(query(`BEGIN;
    INSERT INTO email_sender_rules(mailbox_id,address,blocked)
      VALUES ('${mailbox}','person5000@example.test',false) ON CONFLICT DO NOTHING;
    SELECT blocked FROM email_sender_rules WHERE address='person5000@example.test';
    DELETE FROM agent_mailboxes WHERE id='${mailbox}';
    SELECT count(*) FROM email_sender_rules;
    ROLLBACK;`), 't\n0')
}

if (process.platform === 'win32') process.env.PERMISSION_SUITE_WSL_DOCKER ??= 'Ubuntu'
await withPermissionDatabase('legacy', async ({ sql, clone, url }) => {
  const before = (query) => sql('legacy', 'postgres', query)
  const after = (query) => sql('reduced', 'postgres', query)
  const names = readdirSync(migrations).filter((name) => /^\d+_/.test(name)).sort()
  assert.ok(names.includes(cutover))
  for (const name of names.slice(0, names.indexOf(cutover))) before(migration(name))
  clone('fresh')
  verifyFreshInstall((query) => sql('fresh', 'postgres', query))
  before(seed)
  clone('reduced')
  after('INSERT INTO push_registration_generations VALUES (2,1)')
  assert.throws(() => after(migration(cutover)), /Unexpected push registration generation key/)
  assert.equal(after('SELECT count(*) FROM email_trusted_senders'), '5000')
  after('DELETE FROM push_registration_generations WHERE id=2')
  after(migration(cutover))
  after(migration(sequence))
  after('ANALYZE email_sender_rules')
  verify(after)
  const original = JSON.parse(before(catalog))
  const reduced = JSON.parse(after(catalog))
  console.log({ original, reduced })
  assert.equal(original.tables - reduced.tables, 5)
  assert.equal(original.indexes - reduced.indexes, 13)
  assert.equal(original.enums - reduced.enums, 1)
  assert.equal(original.triggers, reduced.triggers)

  before('VACUUM ANALYZE push_registration_generations, knowledge_change_journal_floor, email_trusted_senders, email_blocked_senders')
  after('VACUUM ANALYZE knowledge_change_journal_floor, email_sender_rules')
  const rounds = [[], []]
  for (let i = 0; i < 5; i++) {
    for (const side of i % 2 ? [1, 0] : [0, 1]) {
      const query = [before, after][side]
      const result = JSON.parse(query(measure(side)))
      result.sender_list_transfer = listTransfer(query, side)
      rounds[side].push(result)
    }
  }
  console.log('Median of five rounds, 100 warmups + 500 samples each. Microseconds, p50/p95/p99.')
  console.log('sender_list_transfer uses 10 warmups and 50 client samples per round.')
  for (const name of Object.keys(rounds[0][0])) {
    const values = rounds.map((runs) => [0, 1, 2].map((i) =>
      runs.map((run) => run[name][i]).sort((a, b) => a - b)[2].toFixed(2)))
    console.log(name, values[0].join('/'), '->', values[1].join('/'))
  }
  if (process.argv.includes('--prisma')) await clientLists(url)
})
