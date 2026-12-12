import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import test from 'node:test'

import { loadConfig } from '../src/index.js'

const EMPTY_DIR = mkdtempSync(`${tmpdir()}/nessie-team-data-config-`)

const load = (env: NodeJS.ProcessEnv) =>
  loadConfig({
    argv: [],
    cwd: EMPTY_DIR,
    env: {
      NESSIE_AUTH_SECRET: 'a'.repeat(64),
      NESSIE_DB_URL: 'postgresql://nessie:nessie@127.0.0.1:5432/nessie',
      ...env,
    },
  })

test('team databases default to on, one primary server, three connections and the plan limits', () => {
  const { teamData } = load({})
  assert.deepEqual(teamData, {
    enabled: true,
    newOn: 'primary',
    poolMax: 3,
    maxTables: 200,
    maxColumns: 300,
    maxRows: 250_000,
    maxBytes: 2 * 1024 * 1024 * 1024,
  })
  assert.equal(teamData.servers, undefined)
})

test('NESSIE_TEAM_DATA accepts exactly on or off', () => {
  assert.equal(load({ NESSIE_TEAM_DATA: 'off' }).teamData.enabled, false)
  assert.equal(load({ NESSIE_TEAM_DATA: 'on' }).teamData.enabled, true)
  assert.equal(load({ NESSIE_TEAM_DATA: '' }).teamData.enabled, true)
  assert.throws(() => load({ NESSIE_TEAM_DATA: 'false' }), /must be "on" or "off"/)
})

test('the scalar settings override the defaults', () => {
  const { teamData } = load({
    NESSIE_TEAM_DATA_POOL_MAX: '5',
    NESSIE_TEAM_DATA_MAX_TABLES: '10',
    NESSIE_TEAM_DATA_MAX_COLUMNS: '20',
    NESSIE_TEAM_DATA_MAX_ROWS: '1000',
    NESSIE_TEAM_DATA_MAX_BYTES: '1048576',
  })
  assert.equal(teamData.poolMax, 5)
  assert.equal(teamData.maxTables, 10)
  assert.equal(teamData.maxColumns, 20)
  assert.equal(teamData.maxRows, 1000)
  assert.equal(teamData.maxBytes, 1_048_576)
  assert.throws(() => load({ NESSIE_TEAM_DATA_POOL_MAX: '0' }))
})

test('a server list is parsed, and new databases go where NESSIE_TEAM_DATA_NEW_ON says', () => {
  const servers = [
    { key: 'primary', adminUrl: 'postgres://admin:secret@db-a:5432/postgres' },
    { key: 'second', adminUrl: 'postgresql://admin:secret@db-b:5432/postgres' },
  ]
  const { teamData } = load({
    NESSIE_TEAM_DATA_SERVERS: JSON.stringify(servers),
    NESSIE_TEAM_DATA_NEW_ON: 'second',
  })
  assert.deepEqual(teamData.servers, servers)
  assert.equal(teamData.newOn, 'second')
})

test('a malformed server list refuses to start and never repeats its value', () => {
  const secret = 'do-not-echo-this-password'
  const failures = [
    { NESSIE_TEAM_DATA_SERVERS: `not json ${secret}` },
    { NESSIE_TEAM_DATA_SERVERS: JSON.stringify({ key: 'primary', adminUrl: `postgres://a:${secret}@h/p` }) },
    { NESSIE_TEAM_DATA_SERVERS: JSON.stringify([{ key: 'primary', adminUrl: `mysql://a:${secret}@h/p` }]) },
    { NESSIE_TEAM_DATA_SERVERS: JSON.stringify([{ key: 'Bad Key', adminUrl: `postgres://a:${secret}@h/p` }]) },
    {
      NESSIE_TEAM_DATA_SERVERS: JSON.stringify([
        { key: 'primary', adminUrl: `postgres://a:${secret}@h/p` },
        { key: 'primary', adminUrl: `postgres://a:${secret}@h2/p` },
      ]),
    },
  ]
  for (const env of failures) {
    assert.throws(() => load(env), (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.ok(!error.message.includes(secret), 'the error message repeats the server list')
      return true
    })
  }
})

test('NESSIE_TEAM_DATA_NEW_ON must name a configured server', () => {
  assert.throws(() => load({ NESSIE_TEAM_DATA_NEW_ON: 'elsewhere' }), /NESSIE_TEAM_DATA_NEW_ON/)
  assert.throws(() => load({
    NESSIE_TEAM_DATA_SERVERS: JSON.stringify([{ key: 'a', adminUrl: 'postgres://x@h/postgres' }]),
  }), /NESSIE_TEAM_DATA_NEW_ON/)
})
