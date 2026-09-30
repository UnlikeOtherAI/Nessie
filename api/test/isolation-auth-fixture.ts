import assert from 'node:assert/strict'

const required = (env: NodeJS.ProcessEnv, name: string): string => {
  const value = env[name]
  assert.ok(value, `${name} is required; isolated PostgreSQL proof cannot skip.`)
  return value
}

/** A portable offline fixture remains separate from every shared/product database. */
export const requireIsolatedAuthFixture = (env: NodeJS.ProcessEnv = process.env): { migrationUrl: string } => {
  const migrationUrl = required(env, 'MIGRATION_DATABASE_URL')
  const original = new URL(migrationUrl)
  const prefix = required(env, 'NESSIE_TEST_DATABASE_ROLE_PREFIX')
  assert.match(prefix, /^[a-z][a-z0-9_]{4,45}$/, 'A protected isolated login prefix is required.')
  assert.match(original.pathname, /^\/nessie_team_isolation_db_(?:api_)?[a-z0-9_]+$/,
    'Use the protected isolated Team test database prefix.')
  assert.equal(decodeURIComponent(original.username), `${prefix}_migrator`, 'Use the fixture original migrator.')
  const classes = [['DATABASE_URL', 'runtime'], ['AUTH_CONTROL_DATABASE_URL', 'auth'],
    ['POLICY_CONTROL_DATABASE_URL', 'policy'], ['DISPATCH_CONTROL_DATABASE_URL', 'dispatch'],
    ['DESCRIPTOR_CONTROL_DATABASE_URL', 'descriptor']] as const
  for (const [variable, role] of classes) {
    const current = new URL(required(env, variable))
    assert.ok(['postgres:', 'postgresql:'].includes(current.protocol))
    assert.equal(current.pathname, original.pathname, 'All fixture logins must use the same isolated database.')
    assert.equal(current.hostname, original.hostname, 'All fixture logins must use the same protected host.')
    assert.equal(current.port, original.port, 'All fixture logins must use the same protected server.')
    assert.equal(decodeURIComponent(current.username), `${prefix}_${role}`, 'Use the fixture configured restricted login.')
  }
  assert.ok(['postgres:', 'postgresql:'].includes(original.protocol))
  return { migrationUrl }
}
