// Focus expensive process-per-file suites on verified-base queue candidates.
// CI Scope has the complete diff. Test jobs have shallow checkouts, so pass
// the paths as a single compressed output, never as shell arguments.
import { readFileSync } from 'node:fs'
import { basename, dirname, posix, resolve } from 'node:path'
import { deflateRawSync, inflateRawSync } from 'node:zlib'

export function encodePrDiff(files) {
  if (!files.length) throw new Error('A focused test run requires a nonempty diff')
  const data = deflateRawSync(JSON.stringify(files)).toString('base64')
  // Use full coverage if the diff cannot fit in one Linux environment value.
  return data.length < 100_000 ? data : ''
}

// Each affected component keeps named regression tests even when the input
// is shared infrastructure with no direct test imports (e.g. a migration).
const checks = {
  foundation: ['auth-login-origin', 'auth-logout-exact-session'],
  agents: ['agent-binding-teams-db', 'agent-funding-attribution'],
  conversations: ['channel-announcements-db', 'channel-decision-policy-contract'],
  knowledge: ['canonical-share-audience-postgres', 'attachment-unlinked-access'],
  'work-boards': ['board-lifecycle-routes', 'approval-effect-authority'],
  finance: ['finance-books-db', 'finance-clients-create-admission'],
  comms: ['client-profiles-db', 'clients-direct-conversation-members'],
  't3-sessions': ['browser-availability-postgres', 'browser-human-key'],
  'mcp-integrations': ['app-connection-sweep-postgres', 'app-connection-request-actions'],
  'billing-ops': ['audit-log-summary-postgres', 'access-check-authorization'],
  'team-admin': ['agent-list-deleted-db', 'agent-mailbox-identity-db', 'access-checks', 'agent-cards'],
  'unit-runtime': ['src/control/agent-email/authority', 'src/control/execution/providers'],
  'unit-tools': ['src/run/advertising-receipt', 'src/run/browser-control-actions'],
}

function modulePath(file) {
  return file.replace(/\.[cm]?[jt]sx?$/, '').replace(/\/index$/, '')
}

export function focusedTests(files, component, root, encoded) {
  if (!encoded) return files
  const diff = JSON.parse(inflateRawSync(Buffer.from(encoded, 'base64')).toString())
  if (!Array.isArray(diff) || !diff.length || diff.some(file => typeof file !== 'string')) {
    throw new Error('Invalid PR test scope')
  }
  const prefix = component === 'team-admin' ? 'packages/team-admin/'
    : component.startsWith('unit-') ? 'worker/' : 'api/'
  const required = checks[component].map(name => (name.startsWith('src/') ? '' : 'test/') + name + '.test.ts')
  for (const name of required) {
    if (!files.includes(name)) throw new Error(`Missing ${component} regression test: ${name}`)
  }
  const changed = new Set(diff.filter(file => file.startsWith(prefix)).map(file => file.slice(prefix.length)))
  const modules = new Set([...changed].map(modulePath))
  const names = new Set([...modules].map(file => basename(file)))
  const selected = files.filter(file => {
    if (required.includes(file) || changed.has(file)) return true
    if (!changed.size) return false
    const stem = basename(file).replace(/(?:-db|-postgres)?\.test\.[jt]sx?$/, '')
    if (names.has(stem)) return true
    const source = readFileSync(resolve(root, file), 'utf8')
    for (const [, specifier] of source.matchAll(/\b(?:from\s*|(?:import|require)\s*\(?\s*)['"](\.\.?\/[^'"]+)['"]/g)) {
      if (modules.has(modulePath(posix.join(dirname(file).replaceAll('\\', '/'), specifier)))) return true
    }
    return false
  })
  console.error(`PR ${component}: ${selected.length}/${files.length} test files\n${selected.join('\n')}`)
  return selected
}
