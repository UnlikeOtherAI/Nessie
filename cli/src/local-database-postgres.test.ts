import assert from 'node:assert/strict'
import test from 'node:test'
import { canAuthenticateToDatabase, postgresEnvironment } from './local-database.js'

test('Postgres URI fields are decoded without treating database names as connection strings', () => {
  const env = postgresEnvironment('postgresql://a%40b:p%3A%26%20@[::1]:55462/a%20name%3Dx')
  assert.equal(env.PGHOST, '::1')
  assert.equal(env.PGPORT, '55462')
  assert.equal(env.PGUSER, 'a@b')
  assert.equal(env.PGPASSWORD, 'p:& ')
  assert.equal(env.PGDATABASE, 'a name=x')
  assert.equal(env.PGSERVICE, undefined)
  assert.equal(env.PGHOSTADDR, undefined)
})

const databaseTest = process.env.DATABASE_URL ? test : test.skip
databaseTest('actual psql authenticates to the configured database and honors connection options', () => {
  const url = new URL(process.env.DATABASE_URL!)
  url.searchParams.set('application_name', 'nessie-cli-postgres-regression')
  url.searchParams.set('schema', 'public')
  assert.equal(canAuthenticateToDatabase(url.toString()), true)
  url.port = '1'
  assert.equal(canAuthenticateToDatabase(url.toString()), false, 'do not connect to an ambient default server')
})
