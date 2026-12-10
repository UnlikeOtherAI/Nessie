// X4 clean-session rediscovery: guards, revision pin and the one cold-start prompt (README.md here).
//
// Shared by the seed (TypeScript, through x4-shared.d.mts), the runner, the grader and the cleanup.
// Generic helpers (fail, env, API sign-in, JSON files) come from the step 0 baseline library, which
// the runbook copies beside this folder: <checkout>/api/scripts/ontology/{baseline,x4}/.
// Nothing here prints a password, a token or the sealed key.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { apiUrl, env, fail } from '../baseline/baseline-lib.mjs'

export const PROTOCOL = 'ontology-x4-clean-session/v1'
/** origin/main when this harness was verified. Product source is identical on t3/ontology-flexibility-proposal. */
export const EXPECTED_REVISION = 'a8aa75e0ba16b5f2e92d32f3c5a95e99d4870b12'
/**
 * What the fixture and the scripts depend on: product source and schema, without package tests. A checkout whose
 * copy of these equals the pin's is accepted (these are pathspecs).
 */
export const PRODUCT_SOURCE_PATHS = ['api/src', 'api/prisma', 'worker/src', 'executor', 'packages',
  ':(exclude)packages/*/test/*']
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])

/** DATABASE_URL on loopback, naming exactly X4_DATABASE_NAME. The URL itself is never printed. */
export const databaseGuard = (script) => {
  const raw = env('DATABASE_URL')
  if (!raw) fail(script, 'DATABASE_URL is not set')
  let url
  try { url = new URL(raw) } catch { fail(script, 'DATABASE_URL is not a URL') }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) fail(script, 'DATABASE_URL is not a postgres URL')
  if (!LOOPBACK.has(url.hostname)) fail(script, `database host must be loopback, not ${url.hostname}`)
  if (url.searchParams.has('host')) fail(script, 'DATABASE_URL must not redirect the host with ?host=')
  const name = decodeURIComponent(url.pathname.replace(/^\//, ''))
  const expected = env('X4_DATABASE_NAME')
  if (!expected) fail(script, 'X4_DATABASE_NAME is not set; name the fixture database explicitly')
  if (name !== expected) fail(script, `DATABASE_URL names "${name}", X4_DATABASE_NAME is "${expected}"`)
  return { host: url.hostname, port: url.port || '5432', name }
}

/** X4_OUT_DIR: absolute and outside every git checkout, so no receipt or key lands in a repository. */
export const outDir = (script, ...sub) => {
  const raw = env('X4_OUT_DIR')
  if (!raw || !isAbsolute(raw)) fail(script, 'X4_OUT_DIR must be an absolute path outside any git checkout')
  const root = resolve(raw)
  for (let at = root; ; at = dirname(at)) {
    if (existsSync(join(at, '.git'))) fail(script, `X4_OUT_DIR ${root} is inside a git checkout (${at})`)
    if (dirname(at) === at) break
  }
  const dir = join(root, ...sub)
  try { mkdirSync(dir, { recursive: true }) } catch (error) {
    fail(script, `cannot create ${dir}: ${error instanceof Error ? error.message : String(error)}`)
  }
  return dir
}

const git = (checkout, args) => {
  try { return execFileSync('git', ['-C', checkout, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() }
  catch { return null }
}

/**
 * The checkout the scripts were copied into (<checkout>/api/scripts/ontology/x4/). It matches when HEAD is the
 * pin, or when its product source (PRODUCT_SOURCE_PATHS) is byte-identical to the pin's. X4_ALLOW_REVISION_MISMATCH=1
 * records a different revision instead of refusing it.
 */
export const revisionStatus = (scriptUrl) => {
  const checkout = env('X4_CHECKOUT', resolve(dirname(fileURLToPath(scriptUrl)), '../../../..'))
  const head = git(checkout, ['rev-parse', 'HEAD'])
  let match = head === EXPECTED_REVISION ? 'exact' : null
  if (!match && head && git(checkout, ['cat-file', '-e', `${EXPECTED_REVISION}^{commit}`]) !== null) {
    const changed = git(checkout, ['diff', '--name-only', EXPECTED_REVISION, head, '--', ...PRODUCT_SOURCE_PATHS])
    if (changed === '') match = 'product-source-identical'
  }
  return { checkout, head, expected: EXPECTED_REVISION, match, allowedMismatch: !match && env('X4_ALLOW_REVISION_MISMATCH') === '1' }
}

export const revisionGuard = (script, scriptUrl) => {
  const status = revisionStatus(scriptUrl)
  if (!status.match && !status.allowedMismatch) {
    fail(script, `checkout ${status.checkout} is at ${status.head ?? 'an unknown revision'}; its product source differs from `
      + `${EXPECTED_REVISION}. Set X4_ALLOW_REVISION_MISMATCH=1 to record it instead`)
  }
  return status
}

export const runHeader = (scriptUrl, extra = {}) => ({
  protocol: PROTOCOL,
  revision: revisionStatus(scriptUrl),
  recordedAt: new Date().toISOString(),
  node: process.version,
  platform: `${process.platform}-${process.arch}`,
  apiUrl: apiUrl(),
  ...extra,
})

export const sha256File = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')

/**
 * The one cold-start prompt (cross-tests.md, X4 "Prompt"): the team, the project and the epic title, nothing
 * else. The six asks restate the sealed key's headings, never its values. Member, agent and the control's
 * title probe all receive exactly this text.
 */
export const coldStartPrompt = ({ team, project, epicTitle }) => [
  `Team: ${team}. Project: ${project}. Epic: "${epicTitle}".`,
  'Using only your own Nessie access, recover where this work stands. Report, and cite every page or ticket',
  'you rely on by its id, giving each page\'s version number:',
  '1. the epic and the original brief;',
  '2. the three current protocol versions;',
  '3. the actual approval state and its scope;',
  '4. the most recent phase outcome, including any phase that has not run;',
  '5. the outstanding failure or decision, and the review dispositions;',
  '6. the next action, its ticket and its named owner.',
  'Answer in six numbered sections.',
].join('\n')

/** The control's second probe: the exact page and ticket ids, nothing else about the case. */
export const exactIdsPrompt = ({ pageIds, ticketIds }) => [
  'Open each of these Nessie items and tell me what it says: its title, its version and its content.',
  `Pages: ${pageIds.join(', ')}.`,
  `Tickets: ${ticketIds.join(', ')}.`,
].join('\n')

export const SESSIONS = ['member', 'agent', 'control-title', 'control-ids']
