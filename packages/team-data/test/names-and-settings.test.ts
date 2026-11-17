import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_TEAM_DATA_CONFIG } from '@nessie/config'

import { quoteIdent, resolveTeamDataSettings, teamConnectionAddress, teamDatabaseNames } from '../src/index.js'

test('a team database and its role are named ntd_ and the team id\'s 32 hex digits', () => {
  const names = teamDatabaseNames('0F8FAD5B-D9CB-469F-A165-70867728950E')
  assert.deepEqual(names, {
    databaseName: 'ntd_0f8fad5bd9cb469fa16570867728950e',
    roleName: 'ntd_0f8fad5bd9cb469fa16570867728950e',
  })
  assert.equal(names.databaseName.length, 36)
  assert.deepEqual(teamDatabaseNames('0f8fad5b-d9cb-469f-a165-70867728950e'), names)
  for (const bad of ['', 'team', '0f8fad5b-d9cb-469f-a165-70867728950e; DROP', '"x"']) {
    assert.throws(() => teamDatabaseNames(bad))
  }
})

test('only physical identifiers are quoted; anything else is refused, not escaped', () => {
  assert.equal(quoteIdent('t_0123456789ab'), '"t_0123456789ab"')
  assert.equal(quoteIdent('_seq'), '"_seq"')
  for (const bad of ['', 'T_x', 'a"b', 'a b', 'x;drop', '1abc', 'a'.repeat(64)]) {
    assert.throws(() => quoteIdent(bad))
  }
})

test('unset, there is one primary server beside the main database, which it protects', () => {
  const settings = resolveTeamDataSettings({
    database: { url: 'postgresql://nessie:pw@db.local:5432/nessie?schema=public&connection_limit=5&sslmode=require',
      poolMax: 10, poolMin: 2, slowQueryMs: 250 },
    teamData: DEFAULT_TEAM_DATA_CONFIG,
  })
  assert.deepEqual([...settings.servers.keys()], ['primary'])
  const primary = settings.servers.get('primary')!
  const admin = new URL(primary.adminUrl)
  assert.equal(admin.pathname, '/postgres')
  assert.equal(admin.hostname, 'db.local')
  assert.equal(admin.searchParams.get('sslmode'), 'require')
  assert.equal(admin.searchParams.has('schema'), false)
  assert.equal(admin.searchParams.has('connection_limit'), false)
  assert.deepEqual(primary.protectedDatabases, ['nessie'])
  assert.deepEqual(settings.limits, { maxTables: 200, maxColumns: 300, maxRows: 250_000, maxBytes: 2 * 1024 ** 3 })

  const address = new URL(teamConnectionAddress(primary,
    teamDatabaseNames('0f8fad5b-d9cb-469f-a165-70867728950e'), 'ab'.repeat(32)))
  assert.equal(address.username, 'ntd_0f8fad5bd9cb469fa16570867728950e')
  assert.equal(address.pathname, '/ntd_0f8fad5bd9cb469fa16570867728950e')
  assert.equal(address.hostname, 'db.local')
})

test('a configured server elsewhere protects nothing it does not host', () => {
  const settings = resolveTeamDataSettings({
    database: { url: 'postgresql://nessie:pw@db.local:5432/nessie', poolMax: 10, poolMin: 2, slowQueryMs: 250 },
    teamData: { ...DEFAULT_TEAM_DATA_CONFIG, newOn: 'other', servers: [
      { key: 'primary', adminUrl: 'postgres://admin:pw@db.local:5432/postgres' },
      { key: 'other', adminUrl: 'postgres://admin:pw@db-2.local:5432/postgres' },
    ] },
  })
  assert.deepEqual(settings.servers.get('primary')!.protectedDatabases, ['nessie'])
  assert.deepEqual(settings.servers.get('other')!.protectedDatabases, [])
  assert.equal(settings.newOn, 'other')
})
