// X4 grader (README.md "Grading"). Run after every session has finished:
//
//   node grade-x4.mjs --key-sha256 <sealed hash> [--key <key.json>] [--member <receipt>] [--agent <receipt>]
//     [--control-title <receipt>] [--control-ids <receipt>] [--seed-privileges <seed-privileges.json>]
//     [--adjudication <adjudication.json>]
//
// It refuses to grade unless key.json hashes to the SHA-256 sealed before the run. A receipt left out is a
// session NOT RUN. Writes grade/verdict-<timestamp>.json and .md to X4_OUT_DIR and prints the table. No database.
// adjudication.json, only for items the grader marks NEEDS_ADJUDICATION:
//   { "member": { "F3": { "verdict": "PASS", "by": "<operator>", "reason": "<why>" }, "stale": { … } }, "agent": { … } }
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { fail, readJson, writeJson } from '../baseline/baseline-lib.mjs'
import { gradeAll, markdownTable } from './x4-grade-lib.mjs'
import { outDir, PROTOCOL, runHeader, sha256File } from './x4-shared.mjs'

const SCRIPT = 'grade-x4'
const args = process.argv.slice(2)
const option = (name) => {
  const index = args.indexOf(`--${name}`)
  return index === -1 ? null : args[index + 1] ?? fail(SCRIPT, `--${name} needs a value`)
}
const out = outDir(SCRIPT, 'grade')
const keyPath = option('key') ?? join(outDir(SCRIPT), 'key.json')
const sealed = option('key-sha256')?.toLowerCase()
if (!sealed || !/^[0-9a-f]{64}$/.test(sealed)) fail(SCRIPT, 'pass --key-sha256 <the 64-hex hash sealed before the run>')
if (!existsSync(keyPath)) fail(SCRIPT, `key not found: ${keyPath}`)
const actual = sha256File(keyPath)
if (actual !== sealed) fail(SCRIPT, `key.json hashes to ${actual}, not the sealed ${sealed}; refusing to grade`, 6)
const key = readJson(keyPath)
if (key.protocol !== PROTOCOL) fail(SCRIPT, `key protocol ${key.protocol} is not ${PROTOCOL}`)

const load = (name) => {
  const path = option(name)
  if (!path) return null
  if (!existsSync(path)) fail(SCRIPT, `--${name} receipt not found: ${path}`)
  const receipt = readJson(path)
  const expected = name
  if (receipt.session !== expected) fail(SCRIPT, `${path} is a ${receipt.session} receipt, not ${expected}`)
  return { path, receipt }
}
const loaded = Object.fromEntries(['member', 'agent', 'control-title', 'control-ids'].map((name) => [name, load(name)]))
const receipts = Object.fromEntries(Object.entries(loaded).map(([name, item]) => [name, item?.receipt ?? null]))
const seedPath = option('seed-privileges')
const adjudicationPath = option('adjudication')
const verdict = gradeAll(key, receipts, {
  seedPrivileges: seedPath ? readJson(seedPath) : null,
  adjudication: adjudicationPath ? readJson(adjudicationPath) : {},
})
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const report = {
  ...runHeader(import.meta.url, { script: SCRIPT }),
  key: { path: keyPath, sha256: actual, sealedMatches: true, sealedAt: key.sealedAt },
  receipts: Object.fromEntries(Object.entries(loaded).map(([name, item]) => [name, item?.path ?? null])),
  seedPrivileges: seedPath, adjudication: adjudicationPath,
  ...verdict,
}
const table = markdownTable(verdict)
writeJson(join(out, `verdict-${stamp}.json`), report)
writeFileSync(join(out, `verdict-${stamp}.md`), `${table}\n`)
console.log(table)
console.log(`\nverdict: ${join(out, `verdict-${stamp}.json`)}`)
process.exit(verdict.overall === 'PASS' ? 0 : verdict.overall === 'FAIL' ? 1 : 7)
