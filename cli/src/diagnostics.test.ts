import assert from 'node:assert/strict'
import test from 'node:test'
import * as Sentry from '@sentry/node'
import { loadConfig } from '@nessie/config'
import { paths } from './local-config.js'
import { renderDoctor } from './local.js'
import { registerDiagnosticSecret, sanitizeDiagnostic } from './diagnostics.js'

test('doctor prints database identity without userinfo or query secrets', () => {
  const config = loadConfig({ argv: [], env: {}, cwd: paths.repoRoot })
  config.database.url = 'postgresql://USER_SENTINEL:PASSWORD_SENTINEL@localhost:9999/fixture?token=QUERY_SENTINEL'
  const lines: string[] = []
  const original = console.log
  console.log = (...args: unknown[]) => { lines.push(args.join(' ')) }
  try {
    renderDoctor({ config, paths, env: {}, dockerAvailable: false, pnpmAvailable: true, postgresReady: false })
  } finally { console.log = original }
  assert.match(lines.join('\n'), /localhost:9999\/fixture.*not ready/)
  assert.doesNotMatch(lines.join('\n'), /SENTINEL/)
})

test('SDK capture keeps exception metadata but sends no sentinel in causes or breadcrumbs', async () => {
  const dsn = process.env.NESSIE_CLI_SENTRY_DSN
  delete process.env.NESSIE_CLI_SENTRY_DSN
  const { reportError } = await import('./error-reporting.js')
  if (dsn !== undefined) process.env.NESSIE_CLI_SENTRY_DSN = dsn
  const originalConsoleError = console.error
  const envelopes: unknown[] = []
  const client = Sentry.init({
    dsn: 'https://fixture@localhost/1', defaultIntegrations: false,
    beforeSend: event => sanitizeDiagnostic(event),
    beforeBreadcrumb: breadcrumb => sanitizeDiagnostic(breadcrumb),
    transport: () => ({
      send: async envelope => { envelopes.push(envelope); return { statusCode: 200 } },
      flush: async () => true,
    }),
  })
  try {
    registerDiagnosticSecret('CAPTURE_SENTINEL')
    Sentry.addBreadcrumb({ category: 'child', data: { stderr: 'CAPTURE_SENTINEL', code: 'ECONNREFUSED' } })
    reportError(Object.assign(new Error('Failed CAPTURE_SENTINEL'), {
      cause: new Error('postgresql://user:CAPTURE_SENTINEL@localhost/fixture'), code: 'ECONNREFUSED',
    }))
    await Sentry.flush(2000)
    assert.ok(envelopes.length > 0)
    assert.doesNotMatch(JSON.stringify(envelopes), /CAPTURE_SENTINEL/)
    assert.match(JSON.stringify(envelopes), /ECONNREFUSED|Failed/)
  } finally {
    await client?.close()
    console.error = originalConsoleError
  }
})
