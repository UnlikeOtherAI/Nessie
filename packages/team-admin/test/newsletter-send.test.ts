import assert from 'node:assert/strict'
import test from 'node:test'

import { newsletterOrigins } from '../src/newsletter-send.js'

const hosted = { api: { port: 5554, publicUrl: 'https://api.nessie.test/' }, mode: 'hosted' }

test("an email's addresses are built on the deployment's two public origins", () => {
  assert.deepEqual(newsletterOrigins(hosted, { NESSIE_ADMIN_PUBLIC_URL: 'https://app.nessie.test/' }),
    { admin: 'https://app.nessie.test', api: 'https://api.nessie.test' })
  // The admin's address as the Clients sign-in returns read it: the public URL, then the origin.
  assert.equal(newsletterOrigins(hosted, { NESSIE_ADMIN_ORIGIN: 'https://admin.internal.test' }).admin,
    'https://admin.internal.test')
  assert.equal(newsletterOrigins(hosted, {
    NESSIE_ADMIN_ORIGIN: 'https://admin.internal.test', NESSIE_ADMIN_PUBLIC_URL: 'https://app.nessie.test',
  }).admin, 'https://app.nessie.test')
})

test('outside local mode an email whose links would lead nowhere is not built', () => {
  assert.throws(() => newsletterOrigins(hosted, {}), /NESSIE_ADMIN_PUBLIC_URL/)
  assert.throws(() => newsletterOrigins(hosted, { NESSIE_ADMIN_PUBLIC_URL: '' }), /NESSIE_ADMIN_PUBLIC_URL/)
  assert.throws(
    () => newsletterOrigins({ api: { port: 5554 }, mode: 'selfHosted' }, { NESSIE_ADMIN_PUBLIC_URL: 'https://app.nessie.test' }),
    /NESSIE_API_PUBLIC_URL/,
  )
})

test('a local install links to itself, on the ports this worktree runs', () => {
  const adminPort = process.env.NESSIE_ADMIN_PORT
  process.env.NESSIE_ADMIN_PORT = '6455'
  try {
    assert.deepEqual(newsletterOrigins({ api: { port: 6454 }, mode: 'local' }, {}),
      { admin: 'http://localhost:6455', api: 'http://localhost:6454' })
  } finally {
    if (adminPort === undefined) delete process.env.NESSIE_ADMIN_PORT
    else process.env.NESSIE_ADMIN_PORT = adminPort
  }
})
