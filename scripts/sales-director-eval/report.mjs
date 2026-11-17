// Markdown report over every run folder in a directory, totals computed as rubric.md states.
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { CRITERIA, formatNumber, loadGold, parseArgs, readJsonIfPresent, scoreRun, usageExit } from './lib.mjs'

const usage = 'node report.mjs --runs <dir> [--out <file.md>]'
const args = parseArgs(process.argv.slice(2), usage, { options: ['runs', 'out'] })
if (!args.runs) usageExit(usage)
const runsDir = resolve(args.runs)
if (!existsSync(runsDir)) usageExit(usage, `no such folder ${runsDir}`)

const cell = (value) => String(value ?? '–').replaceAll('|', '\\|').replace(/\s+/gu, ' ')
const table = (head, rows) => [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`,
  ...rows.map((row) => `| ${row.map(cell).join(' | ')} |`)].join('\n')
const mean = (values) => (values.length ? formatNumber(Math.round(values.reduce((a, b) => a + b, 0)
  / values.length * 10) / 10) : '–')
const unique = (values) => [...new Set(values)].sort()

const runs = readdirSync(runsDir, { withFileTypes: true }).filter((entry) => entry.isDirectory())
  .map((entry) => join(runsDir, entry.name)).filter((path) => existsSync(join(path, 'run.json'))).sort()
  .map((path) => {
    const meta = readJsonIfPresent(join(path, 'run.json'))
    const judge = readJsonIfPresent(join(path, 'judge.json'))
    const counts = readJsonIfPresent(join(path, 'counts.json'))
    return { name: path.slice(runsDir.length + 1), meta, judge, counts,
      score: judge ? scoreRun(judge, loadGold(meta.case)) : null }
  })

const runRows = runs.map(({ name, meta, counts, score }) => {
  const perMessage = counts?.perMessage ?? []
  return [name, meta.case, meta.model, meta.researcher ?? '–',
    score ? formatNumber(score.total) : 'not judged',
    score ? `${score.points}/${score.possible}` : '–',
    score ? (score.useGold ? `${score.found}/${score.listed}` : 'no gold') : '–',
    score ? score.hardFailures : '–',
    counts ? perMessage.filter((message) => message.over300).length : '–',
    counts && perMessage.length ? Math.max(...perMessage.map((message) => message.words)) : '–']
})

const judged = runs.filter((run) => run.score)
const models = unique(runs.map((run) => run.meta.model))
const cases = unique(runs.map((run) => run.meta.case))
const criterionRows = models.map((model) => [model, ...CRITERIA.map((id) => mean(judged
  .filter((run) => run.meta.model === model).map((run) => run.judge.criteria?.[id]?.score)
  .filter((score) => typeof score === 'number')))])
const totalsFor = (filter) => judged.filter(filter).map((run) => run.score.total)
const totalRows = [...models.map((model) => [model, ...cases.map((id) => mean(totalsFor((run) =>
  run.meta.model === model && run.meta.case === id))), mean(totalsFor((run) => run.meta.model === model))]),
['All models', ...cases.map((id) => mean(totalsFor((run) => run.meta.case === id))), mean(totalsFor(() => true))]]

const notes = runs.map(({ name, judge }) => (judge
  ? `### ${name}\n\n- Best: ${judge.best ?? '–'}\n- Worst: ${judge.worst ?? '–'}`
  : `### ${name}\n\nNot judged.`))

const report = `# Sales Director evaluation report

${runs.length} run(s) in \`${runsDir}\`, ${judged.length} judged. Totals follow rubric.md; "–" means no data.

## Runs

${table(['Run', 'Case', 'Model', 'Researcher', 'Total', 'Criteria', 'Gold', 'Hard failures',
    'Messages over 300 words', 'Longest message (words)'], runRows)}

## Mean score per criterion by model

${table(['Model', ...CRITERIA], criterionRows)}

## Mean total by model and case

${table(['Model', ...cases, 'All cases'], totalRows)}

## Best and worst, per run

${notes.join('\n\n')}
`
if (args.out) writeFileSync(resolve(args.out), report)
process.stdout.write(report)
