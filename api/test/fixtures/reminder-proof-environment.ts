import assert from 'node:assert/strict'

export const requireSyntheticReminderEnvironment = (): void => {
  assert.equal(Reflect.get(globalThis, Symbol.for('nessie.test.loopbackOnly')), true,
    'Preload scripts/agent-permissions/loopback-only.cjs before loading the eval.')
  assert.ok(process.env.DATABASE_URL, 'Set DATABASE_URL to a fresh disposable reminder database.')
  const db = new URL(process.env.DATABASE_URL)
  assert.ok(db.protocol === 'postgresql:' || db.protocol === 'postgres:', 'Use a PostgreSQL fixture database.')
  assert.ok(db.hostname === '127.0.0.1' || db.hostname === '[::1]', 'Bind the fixture database to loopback.')
  assert.ok(db.pathname.startsWith('/reminder_'), 'Name the disposable database reminder_ followed by a unique suffix.')
}
