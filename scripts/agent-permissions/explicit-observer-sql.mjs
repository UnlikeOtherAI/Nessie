import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { execDocker } from './suite-database.mjs'

export function captureExplicitSql(port, sql) {
  const args = ['-X', '-qAt', '-w', '-h', '127.0.0.1', '-U', 'admission_observer',
    '-d', 'explicit_resource_evidence_test', '-v', 'ON_ERROR_STOP=1']
  const options = { input: sql, timeout: 25_000 }
  const container = process.env.NESSIE_EXPLICIT_SUITE_CONTAINER
  if (container) {
    assert.match(container, /^nessie-permissions-[0-9a-f-]{36}$/)
    return execDocker(['exec', '-i', container, 'psql', ...args, '-p', '5432'], options)
  }
  return execFileSync(process.env.NESSIE_EXPLICIT_OBSERVER_PSQL || 'psql', [...args, '-p', port], options)
}
