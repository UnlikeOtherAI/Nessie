// Score a run of the `projects.ticket-context` pilot against its sealed key (README "Scoring").
//
//   MCP_P6_KEY_PASSPHRASE=<the custodian's> node score.mjs [--run <id>[,<id>...]] [--out <folder>]
//
// Unseals the key (a development bank's is in the clear), checks both committed hashes, grades every
// receipt of the run, and applies the P6 pilot gate (evals.md "Gates"). Writes score.json and
// score.md into the run's folder. Exit codes: 0 PASS, 1 FAIL, 2 INCONCLUSIVE or BLOCKED.
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { loadBank } from './key.mjs'
import { fail, outDir, readJson, runHeader, writeJson } from './lib.mjs'
import { scoreRun } from './score-lib.mjs'

const SCRIPT = 'score'
const args = process.argv.slice(2)
const value = (flag) => {
  const index = args.indexOf(flag)
  return index === -1 ? undefined : args[index + 1]
}

const percent = (share) => (share === null || share === undefined ? '-' : `${(share * 100).toFixed(1)}%`)
const bound = (entry) => entry.bound ? `n ${entry.bound.n}, fixed ${entry.fixed.length}, broken ${entry.broken.length}, `
  + `difference ${percent(entry.bound.difference)}, lower bound ${percent(entry.bound.lower95)}` : ''

/** Fixed and broken lists come before any aggregate, as the protocol's reporting rule asks. */
export const markdown = (report) => {
  const lines = [`# projects.ticket-context pilot: ${report.verdict}`, '']
  if (report.verdictNote) lines.push(`Not a claim: ${report.verdictNote}.`, '')
  lines.push('| Case | Lane | Status | Fixed first, broken next, then the bound |', '| --- | --- | --- | --- |')
  for (const item of report.cases) {
    lines.push(`| ${item.id} | ${item.lane} | ${item.status} | ${[bound(item), item.because ?? '',
      ...(item.items ? [`items ${JSON.stringify(item.items)}`] : []), ...(item.helps ? [`helps: ${item.helps.status}`] : []),
      ...(item.status === 'FAIL' && item.helps ? [item.helps.because] : [])].filter(Boolean).join('; ')
      + (item.a2 !== undefined ? `A2 ${percent(item.a2)}, A1 ${percent(item.a1)}` : '') } |`)
  }
  for (const [lane, result] of Object.entries(report.lanes)) {
    lines.push('', `## ${lane} lane`, '', '| Arm | Tasks | Success | Absent | Median calls | Median tokens | Argument errors | '
      + 'Repair calls | Wrong runner | First tool in Projects | Order followed / broken |',
      '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |')
    for (const [arm, row] of Object.entries(result.arms)) {
      lines.push(`| ${arm} | ${row.tasks} | ${percent(row.success)} | ${row.absent} | ${row.medianCalls ?? '-'} | `
        + `${row.medianTokens ?? '-'} | ${row.argumentErrors} | ${row.repairCalls} | ${row.wrongRunner} | `
        + `${percent(row.firstToolInProjects)} | ${row.order.followed ?? 0} / ${row.order.broken ?? 0} |`)
    }
    const cost = result.reported['SK-Q2']
    lines.push('', `SK-Q2 (reported): ${cost.status}. Median calls A2 ${cost.measures.calls[0]} against A1 `
      + `${cost.measures.calls[1]}; median tokens ${cost.measures.tokens[0]} against ${cost.measures.tokens[1]}; `
      + `argument errors ${cost.measures.argumentErrors.join(' against ')}; repair calls ${cost.measures.repairCalls.join(' against ')}.`)
    const slices = result.guardrails.slices?.slices ?? []
    if (slices.length) {
      lines.push('', 'Slices (guardrail): ' + slices.map(slice => `${slice.name} ${slice.status} `
        + `(${slice.fixed} fixed, ${slice.broken} broken of ${slice.n})`).join('; ') + '.')
    }
  }
  const design = report.design
  lines.push('', `Design power, computed at ${design.nonInferiority.n} pairs: an equivalent system passes the `
    + `non-inferiority bound with probability ${design.nonInferiority.nonInferior}; one that fixes 6.5% and breaks 3.5% `
    + `passes "equal or better" with ${design.equalOrBetter.equalOrBetter}; a claim that skills help has probability `
    + `${design.improvement.helps} when they truly fix 20% and break 5%.`)
  return lines.join('\n').trim() + '\n'
}

const runsRoot = join(outDir(SCRIPT), 'runs')
const chosen = (value('--run') ?? '').split(',').filter(Boolean)
const runs = chosen.length ? chosen : readdirSync(runsRoot, { withFileTypes: true })
  .filter(entry => entry.isDirectory()).map(entry => entry.name).sort().reverse().slice(0, 1)
if (!runs.length) fail(SCRIPT, `no run under ${runsRoot}`)

const { bank, key, development } = loadBank(SCRIPT)
const receipts = []
const headers = []
for (const run of runs) {
  const folder = join(runsRoot, run)
  if (!existsSync(join(folder, 'run.json'))) fail(SCRIPT, `run ${run} has no run.json`)
  headers.push({ run, ...readJson(join(folder, 'run.json')) })
  const receiptFolder = join(folder, 'receipts')
  if (!existsSync(receiptFolder)) continue
  for (const file of readdirSync(receiptFolder).filter(name => name.endsWith('.json')).sort()) {
    receipts.push(readJson(join(receiptFolder, file)))
  }
}
const first = headers[0]
for (const header of headers) {
  if (header.fingerprint !== bank.fingerprint) {
    fail(SCRIPT, `run ${header.run} was made against another fixture than the bank`)
  }
  if (first.commit && header.commit && header.commit !== first.commit) {
    fail(SCRIPT, `run ${header.run} commit (${header.commit}) differs from ${first.run} (${first.commit})`)
  }
  if (first.bankHash && header.bankHash && header.bankHash !== first.bankHash) {
    fail(SCRIPT, `run ${header.run} bankHash differs from ${first.run}`)
  }
}
const seenCells = new Set()
for (const receipt of receipts) {
  const cell = `${receipt.lane}:${receipt.arm}:${receipt.condition ?? 'default'}:${receipt.item?.id ?? ''}`
  if (seenCells.has(cell)) fail(SCRIPT, `duplicate receipt for cell ${cell}`)
  seenCells.add(cell)
}
const wireFile = join(outDir(SCRIPT), 'wire.json')
const wire = existsSync(wireFile) ? readJson(wireFile) : null
if (wire && wire.fingerprint !== bank.fingerprint) fail(SCRIPT, 'wire.json was written against another fixture')

const { report } = scoreRun({ bank, key, receipts, wire, toolSections: first.toolSections ?? {},
  smallReaderQualified: headers.some(header => header.smallReaderQualified === true)
    && headers.every(header => header.lane !== 'small' || header.smallReaderQualified === true) })
report.runs = runs
report.receipts = receipts.length
report.development = development
const folder = join(runsRoot, runs[0])
writeJson(join(folder, 'score.json'), { ...runHeader(import.meta.url, { script: SCRIPT, runs }), ...report })
const text = markdown(report)
writeFileSync(join(folder, 'score.md'), text)
writeFileSync(join(runsRoot, 'latest-score.md'), text)
console.log(text)
process.exit(report.verdict === 'PASS' ? 0 : report.verdict === 'FAIL' ? 1 : 2)
