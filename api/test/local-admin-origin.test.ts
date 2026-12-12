import assert from 'node:assert/strict'
import test from 'node:test'

import { localAdminOrigin } from '../src/lib/local-admin.js'
import { isOriginAllowed } from '../src/lib/server-origin-policy.js'
import { commsAdminBaseUrl } from '../src/services/comms/oauth-config.js'
import { resolveAdminOrigin } from '../src/routes/mcp/oauth.js'

const ADMIN_ENV = ['NESSIE_ADMIN_PORT', 'NESSIE_ADMIN_PUBLIC_URL', 'NESSIE_ADMIN_ORIGIN'] as const

/** Runs with only `NESSIE_ADMIN_PORT` deciding where the local admin is. */
const withAdminPort = async (port: string | null, run: () => Promise<void> | void): Promise<void> => {
  const saved = ADMIN_ENV.map((name) => [name, process.env[name]] as const)
  for (const name of ADMIN_ENV) delete process.env[name]
  if (port !== null) process.env.NESSIE_ADMIN_PORT = port
  try {
    await run()
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
}

const allowed = (origin: string, mode: 'local' | 'selfHosted' = 'local'): boolean =>
  isOriginAllowed({ allowedOrigins: new Set(), mode, origin })

test('a local install with no moved port trusts and returns to the default admin', async () => {
  await withAdminPort(null, () => {
    assert.equal(allowed('http://localhost:5455'), true)
    assert.equal(allowed('http://127.0.0.1:5455'), true)
    assert.equal(allowed('http://127.0.0.1:5482'), false)
    assert.equal(localAdminOrigin(), 'http://localhost:5455')
  })
})

test('a worktree that moved its admin is the admin local mode trusts, and only that one', async () => {
  await withAdminPort('5482', () => {
    assert.equal(allowed('http://127.0.0.1:5482'), true, 'sign-in and renewal from the moved admin')
    assert.equal(allowed('http://localhost:5482'), true)
    assert.equal(allowed('http://localhost:5455'), false, 'another worktree’s admin is not this API’s')
    assert.equal(allowed('http://localhost:3000'), true, 'the local web landing is unchanged')
  })
})

test('a moved admin port never widens a hosted deployment', async () => {
  await withAdminPort('5482', () => {
    assert.equal(allowed('http://127.0.0.1:5482', 'selfHosted'), false)
    assert.equal(allowed('http://localhost:5455', 'selfHosted'), false)
  })
})

test('OAuth flows send a local person back to their own worktree’s admin', async () => {
  await withAdminPort('5482', () => {
    assert.equal(commsAdminBaseUrl({ mode: 'local' }), 'http://localhost:5482')
    assert.equal(resolveAdminOrigin({ mode: 'local' }), 'http://localhost:5482')
    assert.equal(commsAdminBaseUrl({ mode: 'selfHosted' }), '')
    assert.equal(resolveAdminOrigin({ mode: 'selfHosted' }), null)
  })
})
