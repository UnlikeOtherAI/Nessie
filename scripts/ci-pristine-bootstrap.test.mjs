import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import test from 'node:test'
import { parse } from 'yaml'
import { PRISTINE_BOOTSTRAP_PROFILES, runPristineBootstrapProfiles } from './ci-pristine-bootstrap.mjs'
import { FIXTURE_KEYS, SERVING_LOGINS } from './protected-test-environment.mjs'

const fixtureFor = (group) => {
  const prefix = `ntci_${group}`
  const fixture = { NESSIE_TEST_DATABASE_ROLE_PREFIX: prefix, NESSIE_SCOPE_AUDIENCE: `nessie.test.${group}`,
    NESSIE_SCOPE_SIGNING_KEY_ID: group, NESSIE_SCOPE_SIGNING_KEY_FILE: resolve('/private/tests', group, 'signer') }
  for (const [key, role] of [...SERVING_LOGINS, ['MIGRATION_DATABASE_URL', 'migrator']]) {
    fixture[key] = `postgresql://${prefix}_${role}:${'f'.repeat(32)}@localhost:5432/nessie_team_isolation_db_ci_${group}`
  }
  return fixture
}

test('CI requires every first-owner source profile and provisions each before its isolated child', async () => {
  const events = []
  await runPristineBootstrapProfiles({ ciService: true,
    env: { NESSIE_TEST_ADMIN_DATABASE_URL: 'offline-administrator-sentinel', GITHUB_ENV: '/private/output',
      DATABASE_URL: 'inherited-unsafe-serving-sentinel', NESSIE_TEST_FIXTURE_FILE: '/occupied/fixture' },
    provision: async ({ arguments_, env }) => {
      assert.deepEqual(arguments_.slice(1), ['--local-identity', '--ci-service'])
      assert.equal(env.GITHUB_ENV, undefined)
      assert.equal(env.NESSIE_TEST_ADMIN_DATABASE_URL, 'offline-administrator-sentinel')
      const group = arguments_[0].slice(8); events.push(`provision:${group}`); return group
    },
    load: async (group) => fixtureFor(group),
    verify: async (fixture) => events.push(`verify:${fixture.NESSIE_SCOPE_SIGNING_KEY_ID}`),
    run: async (task, child) => {
      const group = PRISTINE_BOOTSTRAP_PROFILES.find((profile) => profile.task === task).group
      events.push(`run:${group}`)
      for (const key of FIXTURE_KEYS) assert.equal(child[key], fixtureFor(group)[key])
      for (const key of ['NESSIE_TEST_ADMIN_DATABASE_URL', 'NESSIE_TEST_FIXTURE_FILE', 'GITHUB_ENV']) {
        assert.equal(child[key], undefined)
      }
      assert.equal(child.NESSIE_TEST_PRISTINE_DATABASE, 'true')
    },
  })
  assert.deepEqual(events, PRISTINE_BOOTSTRAP_PROFILES.flatMap(({ group }) =>
    [`provision:${group}`, `verify:${group}`, `run:${group}`]))
  assert.deepEqual(PRISTINE_BOOTSTRAP_PROFILES.map(({ group }) => group),
    ['bootstrap_owner', 'bootstrap_sequence', 'bootstrap_origin', 'bootstrap_boot', 'bootstrap_mode'])
  const ci = parse(await readFile(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8'))
  const step = ci.jobs['test-legs'].steps.find((entry) => entry.name === 'Verify five pristine bootstrap profiles')
  assert.equal(step.run, 'node scripts/ci-pristine-bootstrap.mjs --ci-service')
  assert.equal(step['continue-on-error'], undefined)
  assert.match(step.if, /matrix\.group == 'api' && matrix\.shard == '1\/3'/)
})

test('a reused pristine fixture or failed source profile fails before later profiles execute', async () => {
  const calls = []
  const inputs = { provision: async () => 'same', load: async () => fixtureFor('same'), verify: async () => {},
    run: async (task) => { calls.push(task) } }
  await assert.rejects(runPristineBootstrapProfiles(inputs), /different protected database names/)
  assert.equal(calls.length, 1)
  calls.length = 0
  await assert.rejects(runPristineBootstrapProfiles({ ...inputs,
    run: async (task) => { calls.push(task); throw new Error('Original source refused') } }), /Original source refused/)
  assert.equal(calls.length, 1)
})
