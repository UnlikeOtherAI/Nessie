#!/usr/bin/env node

// Keep one GitHub issue that says whether main's admin bundle is over its size
// budget.
//
// A size over its budget does not fail a run on main: that would stop Deploy
// for weight the commit may not have added, which is what happened on
// 23 November 2026. It is reported here instead. A main run whose measurement
// is over a budget opens the issue or rewrites it with the current sizes and
// commit; the run that measures main back under closes it.
//
// Main's runs finish out of order. A run acts only while no newer main run has
// saved a measurement, so an older commit never reopens or closes what a newer
// one decided.
//
//   node scripts/admin-size-issue.mjs <measurement.json>
//
// Reads GITHUB_REPOSITORY, GITHUB_SHA, GITHUB_RUN_ID, GITHUB_SERVER_URL and
// GH_TOKEN. The token needs `issues: write` and `actions: read`, nothing else.

import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { readBaseline } from '../admin/scripts/check-bundle-budget.mjs'
import { ARTIFACT } from './admin-size-baseline.mjs'

export const ISSUE_TITLE = 'Admin bundle is over its size budget on main'
const number = (value) => value.toLocaleString('en-US')
const sizeLine = (sizes) => ['entry', 'initial', 'landing'].filter((name) => sizes[name])
  .map((name) => `${name} ${number(sizes[name].raw)} raw / ${number(sizes[name].gzip)} gzip`
    + ` / ${number(sizes[name].brotli)} br`).join('; ')

/** What the open issue says while main is over a budget. */
export function issueBody({ record, sha, repositoryUrl, runUrl }) {
  const rows = record.over.map((size) => `| ${size.name}, ${size.kind} | ${number(size.measured)}`
    + ` | ${number(size.budget)} | ${number(size.over)} |`)
  return [
    `The admin's first download is over its size budget on \`main\` at ${sha}.`,
    '',
    '| Size | Measured (bytes) | Budget | Over by |',
    '| --- | ---: | ---: | ---: |',
    ...rows,
    '',
    `Every size at this commit: ${sizeLine(record.sizes)}.`,
    '',
    'This does not fail `main` and does not hold a deploy. A pull request fails the Build check only when it is'
      + ` over a budget and larger than \`main\` by more than ${number(record.tolerance.raw)} raw bytes or`
      + ` ${number(record.tolerance.gzip)} gzip bytes.`,
    '',
    `To get back under, load the code a screen does not need at once on demand ([admin first load](${repositoryUrl}`
      + '/blob/main/docs/standards/admin/first-load.md)). If the weight belongs in the first download, raise the budget'
      + ' in `admin/scripts/check-bundle-budget.mjs`, in the change that needs the room, and say why.',
    '',
    `The run that measures \`main\` back under its budgets closes this issue. Measured by ${runUrl}.`,
  ].join('\n')
}

/** What the issue is told when it is closed. */
export function closingComment({ record, sha, runUrl }) {
  return `\`main\` is back under its size budgets at ${sha}: ${sizeLine(record.sizes)}. Measured by ${runUrl}.`
}

/**
 * Bring the issue in line with this run's measurement. Returns what was done:
 * `opened`, `updated`, `closed`, `nothing` (under budget, no issue) or
 * `skipped` (a newer main run has measured).
 */
export function syncSizeIssue({ repository, sha, runId, serverUrl = 'https://github.com', record }, { gh }) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository ?? '') || !/^[a-f0-9]{40}$/.test(sha ?? '') || !/^\d+$/.test(String(runId ?? ''))) {
    throw new Error('The run that measured the admin bundle is not identified')
  }
  const api = (args) => JSON.parse(gh(['api', ...args]))
  const saved = api([`repos/${repository}/actions/artifacts?name=${ARTIFACT}&per_page=100`]).artifacts ?? []
  const newer = saved.find((artifact) => artifact.workflow_run?.head_branch === 'main'
    && artifact.workflow_run.head_repository_id === artifact.workflow_run.repository_id
    && Number(artifact.workflow_run.id) > Number(runId))
  if (newer) return { action: 'skipped', reason: `run ${newer.workflow_run.id} has measured a newer commit` }

  const repositoryUrl = `${serverUrl}/${repository}`
  const runUrl = `${repositoryUrl}/actions/runs/${runId}`
  // Listed, not searched: the search index lags, and a run seconds after another would open a second issue.
  const open = JSON.parse(gh(['issue', 'list', '--repo', repository, '--state', 'open', '--limit', '1000',
    '--json', 'number,title']))
  const issue = open.find((candidate) => candidate.title === ISSUE_TITLE)
  if (record.over.length) {
    const body = issueBody({ record, sha, repositoryUrl, runUrl })
    if (!issue) {
      const created = api(['-X', 'POST', `repos/${repository}/issues`, '-f', `title=${ISSUE_TITLE}`, '-f', `body=${body}`])
      return { action: 'opened', issue: created.number }
    }
    api(['-X', 'PATCH', `repos/${repository}/issues/${issue.number}`, '-f', `body=${body}`])
    return { action: 'updated', issue: issue.number }
  }
  if (!issue) return { action: 'nothing' }
  api(['-X', 'POST', `repos/${repository}/issues/${issue.number}/comments`, '-f',
    `body=${closingComment({ record, sha, runUrl })}`])
  api(['-X', 'PATCH', `repos/${repository}/issues/${issue.number}`, '-f', 'state=closed', '-f', 'state_reason=completed'])
  return { action: 'closed', issue: issue.number }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const path = process.argv[2]
  if (!path) {
    console.error('Usage: node scripts/admin-size-issue.mjs <measurement.json>')
    process.exit(2)
  }
  const { baseline: record, reason } = await readBaseline(path)
  if (!record || !Array.isArray(record.over)) throw new Error(`No admin bundle measurement to report: ${reason ?? path}`)
  const result = syncSizeIssue({
    repository: process.env.GITHUB_REPOSITORY, sha: process.env.GITHUB_SHA, runId: process.env.GITHUB_RUN_ID,
    serverUrl: process.env.GITHUB_SERVER_URL, record,
  }, { gh: (args) => execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }) })
  console.log(`Admin bundle ${record.over.length ? 'over' : 'under'} budget on main: issue ${result.action}`
    + `${result.issue ? ` (#${result.issue})` : ''}${result.reason ? `, ${result.reason}` : ''}.`)
}
