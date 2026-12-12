#!/usr/bin/env node

// Fetch main's measurement of the admin's first download, for a branch to be
// compared with.
//
// CI's Build check saves every main commit's measurement as the
// `admin-bundle-size` artifact (admin/scripts/check-bundle-budget.mjs writes
// the file). A branch is compared with the newest main commit at or before its
// merge-base that has one, so it is judged on the weight it adds and not on
// what main already carries, or on what main gained after the branch left it.
// A main commit whose run did not build the admin has no measurement; the
// commit before it has the same bytes.
//
// This never fails a job. With no measurement to be had it says why, and the
// size check then applies the budget as it stands.
//
//   node scripts/admin-size-baseline.mjs <out.json>
//
// Reads GITHUB_REPOSITORY and GH_TOKEN, and ADMIN_SIZE_MERGE_BASE when the
// caller already knows the merge-base (scripts/ci-scope.mjs resolves it).

import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { readBaseline } from '../admin/scripts/check-bundle-budget.mjs'

export const ARTIFACT = 'admin-bundle-size'
export const MEASUREMENT_FILE = 'bundle-size.json'
const COMMIT = /^[a-f0-9]{40}$/

/**
 * The newest measurement saved by a run of this repository's main branch whose
 * commit is the merge-base or an ancestor of it. `isAtOrBefore` answers for one
 * commit; the artifacts are the API's listing for the artifact's name.
 */
export function pickBaseline(artifacts, { isAtOrBefore }) {
  return artifacts
    .filter((artifact) => artifact.name === ARTIFACT && !artifact.expired
      && artifact.workflow_run?.head_branch === 'main'
      && artifact.workflow_run.head_repository_id === artifact.workflow_run.repository_id
      && COMMIT.test(artifact.workflow_run.head_sha ?? ''))
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .find((artifact) => isAtOrBefore(artifact.workflow_run.head_sha))
}

/** Main's measurement for this merge-base, written to `out`; or the reason there is none. */
export async function fetchBaseline({ repository, mergeBase, out }, { gh, isAtOrBefore }) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository ?? '')) return { found: false, reason: 'no repository to ask' }
  if (!COMMIT.test(mergeBase ?? '')) return { found: false, reason: 'no merge-base with main' }
  const listing = JSON.parse(gh(['api', `repos/${repository}/actions/artifacts?name=${ARTIFACT}&per_page=100`]))
  const artifact = pickBaseline(listing.artifacts ?? [], { isAtOrBefore: (sha) => isAtOrBefore(sha, mergeBase) })
  if (!artifact) {
    return { found: false, reason: `no main commit at or before ${mergeBase.slice(0, 10)} has a saved measurement` }
  }
  const directory = mkdtempSync(join(tmpdir(), 'nessie-admin-size-'))
  try {
    gh(['run', 'download', String(artifact.workflow_run.id), '--repo', repository, '--name', ARTIFACT, '--dir', directory])
    const { baseline, reason } = await readBaseline(join(directory, MEASUREMENT_FILE))
    if (!baseline) return { found: false, reason }
    // The commit is the one the run names, not whatever the file says about itself.
    const commit = artifact.workflow_run.head_sha
    mkdirSync(dirname(resolve(out)), { recursive: true })
    writeFileSync(out, `${JSON.stringify({ ...baseline, commit }, null, 2)}\n`)
    return { found: true, commit, runId: artifact.workflow_run.id, sizes: baseline.sizes }
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

const git = (args) => {
  try {
    return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return null
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = process.argv[2]
  if (!out) {
    console.error('Usage: node scripts/admin-size-baseline.mjs <out.json>')
    process.exit(2)
  }
  let result
  try {
    result = await fetchBaseline({
      repository: process.env.GITHUB_REPOSITORY,
      mergeBase: process.env.ADMIN_SIZE_MERGE_BASE || git(['merge-base', 'HEAD', 'origin/main']),
      out,
    }, {
      gh: (args) => execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }),
      isAtOrBefore: (sha, mergeBase) => git(['merge-base', '--is-ancestor', sha, mergeBase]) !== null,
    })
  } catch (error) {
    result = { found: false, reason: `the measurement could not be fetched (${String(error.message).split('\n')[0]})` }
  }
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `found=${result.found}\n`)
  console.log(result.found
    ? `Comparing with main at ${result.commit} (run ${result.runId}): entry ${result.sizes.entry?.raw} raw,`
      + ` initial ${result.sizes.initial?.raw} raw. Written to ${out}.`
    : `No measurement of main to compare with: ${result.reason}. The size budget applies as it stands.`)
}
