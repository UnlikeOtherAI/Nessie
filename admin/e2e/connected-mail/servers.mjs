import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { ADMIN_PORT, ADMIN_URL, adminMode } from '../navigation/lib/config.mjs'
import { startAdmin as startHarnessAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const adminRoot = resolve(here, '..', '..')
const repoRoot = resolve(adminRoot, '..')

// How long a probe waits for an answer: the navigation harness's own, since a
// dev server that is up but busy compiling can take more than a second to
// answer — and a probe that gives up early reads it as nothing listening.
const PROBE_TIMEOUT_MS = 2_000

// The port is decided in one place for every browser suite
// (`../navigation/lib/config.mjs`), so `NAV_E2E_ADMIN_PORT` moves this suite
// off 5455 exactly as it moves the others.
export const adminUrl = ADMIN_URL

// Which checkout is on the port. Nothing in the response says: every checkout
// serves the same `index.html` and the same `@vite/client`, and a foreign
// server will happily serve this worktree's files if they sit inside its own
// root. What does distinguish them is Vite's file-serving boundary — it
// answers `/@fs/<absolute path>` with 403 when the file **exists** and lies
// outside the server's workspace root, and otherwise falls through to the SPA
// fallback. So the question is not "can you read this" but "do you refuse what
// you should not reach", and pinning the root down takes two probes:
//
//   - a file inside this worktree must be SERVED. Another worktree's server
//     refuses it: sibling roots do not contain each other.
//   - a file in the nearest package *above* this worktree must be REFUSED.
//     Worktrees live under `<repo>/.claude/worktrees/`, so a dev server
//     started from the main checkout contains this one and would pass the
//     first probe on containment alone.
//
// Both name files that really exist, because the 403 is what carries the
// signal and Vite answers a path it cannot find with index.html either way.
const servedProbe = resolve(adminRoot, 'package.json')

const nearestPackageAbove = () => {
  let directory = dirname(repoRoot)
  for (;;) {
    const candidate = resolve(directory, 'package.json')
    if (existsSync(candidate)) return candidate
    const parent = dirname(directory)
    // A checkout that is not nested inside another package — CI, and any
    // ordinary clone — has nothing above it to be confused with, so the first
    // probe stands alone.
    if (parent === directory) return null
    directory = parent
  }
}

const refusedProbe = nearestPackageAbove()

const probeStatus = async (absolutePath) => {
  try {
    const response = await fetch(`${adminUrl}/@fs/${absolutePath}`, {
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    })
    return response.status
  } catch {
    return 0
  }
}

/**
 * Who owns the port right now.
 *
 * - `unreachable` — nothing is listening; this run starts its own server.
 * - `ours` — this worktree's Vite dev server; adopt it, which is what keeps
 *   the suite from fighting a local `pnpm dev`.
 * - `foreign` — something else answers. Historically that was adopted too, on
 *   the strength of `@vite/client` alone: a second worktree's dev server
 *   passes that test, and the suite then rendered *its* branch and reported
 *   the result as if it were this one's.
 */
const identify = async () => {
  let index
  try {
    index = await fetch(adminUrl, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) })
  } catch {
    return 'unreachable'
  }
  // The suite needs Vite's real development server rather than a static
  // preview, and this also verifies the project's required HMR client is
  // present before the browser starts exercising the production shell.
  if (!index.ok || !(await index.text()).includes('@vite/client')) return 'foreign'
  if (await probeStatus(servedProbe) !== 200) return 'foreign'
  if (refusedProbe && await probeStatus(refusedProbe) !== 403) return 'foreign'
  return 'ours'
}

const waitForOurs = async (timeout = 60_000) => {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await identify() === 'ours') return true
    await new Promise((done) => setTimeout(done, 200))
  }
  return false
}

const occupiedMessage = () => [
  `Port ${ADMIN_PORT} is answering, but not from this worktree.`,
  'This suite used to adopt whatever served @vite/client there, so a second',
  "worktree's `pnpm dev` made it render that checkout and report the result as",
  'this one — a pass or a failure belonging to somebody else\'s branch.',
  'Stop that server, or give this run its own port:',
  `  NAV_E2E_ADMIN_PORT=<free port> pnpm --filter @nessie/admin test:e2e:connected-mail`,
].join('\n')

export const startAdmin = async ({ workspaceSources = false } = {}) => {
  const owner = await identify()
  if (owner === 'ours' && workspaceSources) {
    throw new Error('Source-isolated fixtures require a fresh admin; this worktree already has one running.')
  }
  if (owner === 'ours') return { adopted: true, stop: async () => {} }
  if (owner === 'foreign') throw new Error(occupiedMessage())
  if (adminMode() === 'preview') {
    throw new Error('This suite needs Vite\'s development server; unset NAV_E2E_ADMIN_MODE=preview.')
  }
  // Started as every other browser suite starts it: node running Vite's own
  // entry in a process group of its own, stopped with its whole tree
  // (`taskkill /t` on Windows). A direct spawn of `node_modules/.bin/vite`
  // runs a shell shim, which Windows cannot execute (ENOENT).
  const server = await startHarnessAdmin({ reuseExisting: false,
    env: workspaceSources ? { NESSIE_UI_CATALOG_E2E_FIXTURE: '1' } : {} })
  if (!await waitForOurs()) {
    await stopProcess(server)
    throw new Error(`The admin on ${ADMIN_PORT} is not this worktree's:\n${server.output().slice(-3_000)}`)
  }
  return { adopted: false, stop: () => stopProcess(server) }
}

// Vite compiles on demand, so the first page a fresh dev server serves is its
// compile: the dependency scan and pre-bundle (when `node_modules/.vite` is
// cold or stale), then the ~1,400 modules the shell imports before
// DOMContentLoaded. On the Windows build machine that took 13–20 s beside
// other work, and 137 s and 260 s with the run held to one and two cores while
// other worktrees built and tested, where the next page on the same server
// took 10–31 s. The suites give each navigation 60 s, so the first `goto`
// timed out before any assertion ran. How long the compile takes depends on
// what else the machine is doing, so this allowance does not time it: it only
// ends a server that never finishes, and then names what was still open.
export const FIRST_PAGE_TIMEOUT_MS = 600_000

/** Load `path` once, so the suite's own navigations meet a compiled app. */
export const warmAdmin = async (browser, path) => {
  const context = await browser.newContext()
  // No API runs beside these suites, and the default API port may be another
  // worktree's: the warm-up needs modules, not answers.
  await context.route('**/api/**', (route) => route.abort())
  const page = await context.newPage()
  const open = new Set()
  page.on('request', (request) => open.add(request))
  page.on('requestfinished', (request) => open.delete(request))
  page.on('requestfailed', (request) => open.delete(request))
  try {
    await page.goto(`${adminUrl}${path}`, { timeout: FIRST_PAGE_TIMEOUT_MS, waitUntil: 'domcontentloaded' })
  } catch (error) {
    const waiting = [...open].slice(0, 3).map((request) => new URL(request.url()).pathname)
    throw new Error(`The admin did not compile ${path} within ${FIRST_PAGE_TIMEOUT_MS / 1_000} s `
      + `(${open.size} requests still open${waiting.length ? `: ${waiting.join(', ')}` : ''})`, { cause: error })
  } finally {
    await context.close()
  }
}
