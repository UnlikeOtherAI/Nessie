// Delete the workflow artifacts nothing can use any more. Retention alone is
// too coarse for this repository: its shortest setting is a day, and a day of
// production images — three per CI run, ~800 MB together, on every branch push
// and every merge — is more than the plan's whole Actions storage. On
// 2026-10-06 the account sat at 100% of 50 GB.
//
// What Deploy needs decides what stays (docs/deployment/redeploying.md). The
// gate promotes the newest verified commit on main from the images saved by
// that commit's own successful CI run, or by a branch run on its identical
// tree, and a revision with no artifact fails promotion — it is never rebuilt.
// So these are never deleted:
//   - the production images of the newest KEEP_MAIN_RUNS successful main runs;
//   - a branch run's images while main holds a commit with that run's tree
//     which is not yet verified by a run of its own;
//   - any production image younger than its grace period, whose run may still
//     be going, be rerun, or be about to be merged.
// Main's admin size measurement stays for its whole retention: it is a few
// hundred bytes, and a branch that left main weeks ago is judged against it
// (docs/standards/build-and-release.md).
// Everything else goes once it is past its window.
import { appendFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

export const DEPLOY_BRANCH = 'main'
export const KEEP_MAIN_RUNS = 5
const HOUR = 3_600_000

export const WINDOWS = {
  // A main run uploads its images before its tests finish, and a failed leg
  // can be rerun into a success that reuses them.
  mainImageGraceHours: 6,
  // A branch's images matter only for the merge that lands its exact tree.
  branchImageHours: 2,
  // Build records nothing reads.
  buildRecordHours: 3,
  // Installers and bundles a later job of the same run downloads, with room
  // for a release waiting on an environment approval.
  otherHours: 48,
  // Main's admin size measurement, read by every branch's size check.
  mainBundleSizeHours: 30 * 24,
}

const isProductionImage = (name) => /^production-image-(app|admin|web)$/.test(name)
const isBuildRecord = (name) => name.endsWith('.dockerbuild')
const isBundleSize = (name) => name === 'admin-bundle-size'

/**
 * Sort every unexpired artifact into kept or deleted, from metadata already
 * read, so the policy is unit-testable. `protectedMainRunIds` are the newest
 * successful main CI runs; `protectedBranchRunIds` are branch runs the deploy
 * gate could still promote through an identical tree.
 */
export function decidePurge({
  artifacts,
  protectedMainRunIds,
  protectedBranchRunIds = [],
  now,
  windows = WINDOWS,
}) {
  const mainRuns = new Set(protectedMainRunIds.map(String))
  const branchRuns = new Set(protectedBranchRunIds.map(String))
  const kept = []
  const deleted = []

  for (const artifact of artifacts) {
    if (artifact.expired) continue
    const ageHours = (now - Date.parse(artifact.created_at)) / HOUR
    const runId = String(artifact.workflow_run?.id)
    const onMain = artifact.workflow_run?.head_branch === DEPLOY_BRANCH
    let group
    let keep

    if (isProductionImage(artifact.name) && onMain) {
      group = 'main production images'
      keep = mainRuns.has(runId)
        ? 'one of the newest successful main CI runs'
        : ageHours < windows.mainImageGraceHours && `younger than ${windows.mainImageGraceHours} h`
    } else if (isProductionImage(artifact.name)) {
      group = 'branch production images'
      keep = branchRuns.has(runId)
        ? 'its tree is an unverified commit on main'
        : ageHours < windows.branchImageHours && `younger than ${windows.branchImageHours} h`
    } else if (isBundleSize(artifact.name) && onMain) {
      group = 'main admin size measurements'
      keep = ageHours < windows.mainBundleSizeHours && `younger than ${windows.mainBundleSizeHours / 24} days`
    } else if (isBuildRecord(artifact.name)) {
      group = 'docker build records'
      keep = ageHours < windows.buildRecordHours && `younger than ${windows.buildRecordHours} h`
    } else {
      group = 'desktop, release and other artifacts'
      keep = ageHours < windows.otherHours && `younger than ${windows.otherHours} h`
    }

    if (keep) kept.push({ artifact, group, why: keep })
    else deleted.push({ artifact, group })
  }

  // Largest first: a run that stops early has still freed the most it could.
  deleted.sort((a, b) => b.artifact.size_in_bytes - a.artifact.size_in_bytes)
  return { deleted, kept }
}

/**
 * Branch runs whose images the gate could still promote: main's commits above
 * its newest own-verified one can each be verified through a successful branch
 * run on the identical tree.
 */
export function promotableBranchRunIds({ mainCommits, verifiedMainShas, branchRuns }) {
  const verified = new Set(verifiedMainShas)
  const pendingTrees = new Set()
  for (const commit of mainCommits) {
    if (verified.has(commit.sha)) break
    if (commit.tree) pendingTrees.add(commit.tree)
  }
  return branchRuns
    .filter((run) => run.head_branch !== DEPLOY_BRANCH && pendingTrees.has(run.head_commit?.tree_id))
    .map((run) => run.id)
}

const gb = (bytes) => `${(bytes / 1e9).toFixed(2)} GB`

/** Per group: what stayed, what went, in counts and bytes. */
export function summarise({ kept, deleted }) {
  const groups = new Map()
  const row = (group) => {
    if (!groups.has(group)) groups.set(group, { deleted: 0, deletedBytes: 0, group, kept: 0, keptBytes: 0 })
    return groups.get(group)
  }
  for (const { artifact, group } of kept) {
    row(group).kept += 1
    row(group).keptBytes += artifact.size_in_bytes
  }
  for (const { artifact, group } of deleted) {
    row(group).deleted += 1
    row(group).deletedBytes += artifact.size_in_bytes
  }
  return [...groups.values()].sort((a, b) => b.deletedBytes - a.deletedBytes)
}

const api = process.env.GITHUB_API_URL ?? 'https://api.github.com'

// Every workflow in the repository draws on one hourly GITHUB_TOKEN budget,
// the deploy gate included. The purge stops while there is still enough of it
// left for them and carries on at its next run.
const RATE_FLOOR = 300
let rateRemaining = Infinity

const github = async (path, { method = 'GET' } = {}) => {
  const token = process.env.GITHUB_TOKEN
  if (!token) throw new Error('GITHUB_TOKEN is required to purge artifacts')
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetch(`${api}${path}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
      },
      method,
      signal: AbortSignal.timeout(30_000),
    }).catch((error) => ({ ok: false, status: 0, statusText: error.message }))
    const remaining = Number(response.headers?.get('x-ratelimit-remaining'))
    if (Number.isFinite(remaining) && response.headers.get('x-ratelimit-remaining') !== null) rateRemaining = remaining
    if (response.ok) return method === 'DELETE' ? null : response.json()
    // An artifact that is already gone is the outcome the purge wanted.
    if (method === 'DELETE' && response.status === 404) return null
    const transient = response.status === 0 || response.status >= 500
    if (!transient || attempt === 4) throw new Error(`GitHub API ${method} ${path} returned ${response.status}`)
    await new Promise((resolve) => setTimeout(resolve, attempt * 2_000))
  }
}

const listArtifacts = async (repository) => {
  const artifacts = []
  for (let page = 1; ; page += 1) {
    const body = await github(`/repos/${repository}/actions/artifacts?per_page=100&page=${page}`)
    artifacts.push(...(body.artifacts ?? []))
    if ((body.artifacts ?? []).length < 100) return artifacts
    if (rateRemaining < RATE_FLOOR) throw new Error('not enough API budget left to list every artifact')
  }
}

// Extra protection only: without it, a branch run's images are still kept for
// their grace period.
const optional = async (what, read, fallback) => {
  try {
    return await read()
  } catch (error) {
    console.error(`purge: ${what} unavailable (${error.message}); continuing without it`)
    return fallback
  }
}

const main = async () => {
  const repository = process.env.GITHUB_REPOSITORY
  if (!repository) throw new Error('GITHUB_REPOSITORY is required')
  const dryRun = process.env.PURGE_DRY_RUN !== 'false'
  const maxDeletes = Number(process.env.PURGE_MAX_DELETES ?? 500)

  // The same listing the deploy gate verifies main's commits from. Without it
  // nothing can be shown to be safe, so nothing is deleted.
  const { workflow_runs: mainRuns = [] } = await github(
    `/repos/${repository}/actions/workflows/ci.yml/runs?branch=${DEPLOY_BRANCH}&event=push&status=success&per_page=50`,
  )
  const trusted = mainRuns.filter((run) => (
    run.head_branch === DEPLOY_BRANCH
    && run.repository?.full_name === repository
    && run.head_repository?.full_name === repository
  ))
  if (!trusted.length) throw new Error('no successful main CI run found — refusing to delete anything')
  const protectedMainRunIds = trusted.slice(0, KEEP_MAIN_RUNS).map((run) => run.id)

  const protectedBranchRunIds = await optional('identical-tree branch runs', async () => {
    const [commits, branchRuns] = await Promise.all([
      github(`/repos/${repository}/commits?sha=${DEPLOY_BRANCH}&per_page=100`),
      github(`/repos/${repository}/actions/workflows/ci.yml/runs?event=push&status=success&per_page=100`),
    ])
    return promotableBranchRunIds({
      branchRuns: branchRuns.workflow_runs ?? [],
      mainCommits: commits.map((commit) => ({ sha: commit.sha, tree: commit.commit?.tree?.sha })),
      verifiedMainShas: trusted.map((run) => run.head_sha),
    })
  }, [])

  const artifacts = await listArtifacts(repository)
  const decision = decidePurge({ artifacts, now: Date.now(), protectedBranchRunIds, protectedMainRunIds })

  const describe = ({ artifact }) => (
    `${artifact.name}  ${gb(artifact.size_in_bytes)}  ${artifact.created_at}  `
    + `${artifact.workflow_run?.head_branch ?? '?'}  run ${artifact.workflow_run?.id}`
  )
  console.log(`Kept production images (${dryRun ? 'dry run' : 'live'}):`)
  for (const entry of decision.kept) {
    if (isProductionImage(entry.artifact.name)) console.log(`  keep    ${describe(entry)}  — ${entry.why}`)
  }

  let freed = 0
  let done = 0
  let stopped = ''
  for (const entry of decision.deleted) {
    if (done >= maxDeletes) stopped = `the ${maxDeletes}-deletion limit of one run`
    else if (rateRemaining < RATE_FLOOR) stopped = 'the API budget kept for other workflows'
    if (stopped) break
    if (!dryRun) await github(`/repos/${repository}/actions/artifacts/${entry.artifact.id}`, { method: 'DELETE' })
    console.log(`  ${dryRun ? 'would delete' : 'deleted'}  ${describe(entry)}`)
    freed += entry.artifact.size_in_bytes
    done += 1
  }

  const rows = summarise(decision)
  const total = (key) => rows.reduce((sum, row) => sum + row[key], 0)
  const verb = dryRun ? 'Would free' : 'Freed'
  const lines = [
    `### Artifact purge${dryRun ? ' — dry run, nothing deleted' : ''}`,
    '',
    `${verb} **${gb(freed)}** in ${done} artifact(s). ${artifacts.length} listed, ${decision.kept.length} kept (${gb(total('keptBytes'))}).`,
    stopped ? `\nStopped at ${stopped}: ${decision.deleted.length - done} more (${gb(total('deletedBytes') - freed)}) wait for the next run.` : '',
    '',
    '| Artifacts | Kept | Kept size | To delete | Delete size |',
    '| --- | ---: | ---: | ---: | ---: |',
    ...rows.map((row) => `| ${row.group} | ${row.kept} | ${gb(row.keptBytes)} | ${row.deleted} | ${gb(row.deletedBytes)} |`),
    '',
    `Production images kept for main CI runs ${protectedMainRunIds.join(', ')}`
      + (protectedBranchRunIds.length ? ` and identical-tree branch runs ${protectedBranchRunIds.join(', ')}.` : '.'),
  ].join('\n')
  console.log(`\n${lines}`)
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `${lines}\n`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`artifact purge failed: ${error.message}`)
    process.exitCode = 1
  })
}
