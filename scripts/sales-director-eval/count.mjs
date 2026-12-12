// Structural counts for one run, no judgement of meaning. Writes <run>/counts.json and prints it.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { csvRows, fileSize, filesIn, loadRun, parseArgs, usageExit, walkFiles, words } from './lib.mjs'

const usage = 'node count.mjs --run <dir>'
const args = parseArgs(process.argv.slice(2), usage, { options: ['run'] })
if (!args.run) usageExit(usage)

let run
try {
  ({ run } = loadRun(args.run))
} catch (error) {
  console.error(error.message)
  process.exit(1)
}

const listItem = /^(\s*)(?:[-*+]|\d+[.)])\s/u
const heading = /^\s{0,3}#{1,6}\s/u
const indentOf = (line) => /^\s*/u.exec(line)[0].length
// A bold label is a line whose text, after an optional list marker, opens with **.
const boldLabel = (line) => /^\s*(?:(?:[-*+]|\d+[.)])\s+)?\*\*/u.test(line)

// The hand-back format is fixed by harness.md: "**Pages read**" followed by the pages.
const pagesRead = (text) => {
  const lines = text.split(/\r?\n/u)
  const start = lines.findIndex((line) => (heading.test(line) || boldLabel(line)) && /pages read/iu.test(line))
  if (start < 0) return null
  const labelIndent = indentOf(lines[start])
  let items = 0
  for (const line of lines.slice(start + 1)) {
    if (heading.test(line) || (boldLabel(line) && indentOf(line) <= labelIndent)) break
    if (listItem.test(line)) items += 1
  }
  if (items) return items
  // Pages written inline on the label line, e.g. "**Pages read**: SKILL.md, first-day.md".
  const inline = lines[start].split(/pages read\**:?/iu)[1] ?? ''
  return inline.split(/,|→|->/u).map((part) => part.trim()).filter(Boolean).length
}

const workspace = join(run, 'workspace')
const sales = join(workspace, 'Sales')
const stageOf = (file, prefix) => Number(file.slice(prefix.length, -3))
const numbered = (prefix) => filesIn(workspace, (file) => new RegExp(`^${prefix}\\d+\\.md$`, 'u').test(file))
  .sort((a, b) => stageOf(a, prefix) - stageOf(b, prefix))

const messages = numbered('to-owner-').map((file) => {
  const text = readFileSync(join(workspace, file), 'utf8')
  const count = words(text)
  return { file, stage: stageOf(file, 'to-owner-'), words: count,
    numberedItems: text.split(/\r?\n/u).filter((line) => /^\s*\d+[.)]\s/u.test(line)).length,
    over200: count > 200, over300: count > 300 }
})

const pagesReadByStage = {}
for (const file of numbered('handback-')) {
  pagesReadByStage[stageOf(file, 'handback-')] = pagesRead(readFileSync(join(workspace, file), 'utf8'))
}

const csvs = walkFiles(sales).filter((path) => path.toLowerCase().endsWith('.csv'))
  .sort((a, b) => fileSize(b) - fileSize(a))
const scheduled = join(workspace, 'scheduled-tasks.md')

const counts = {
  messages: messages.length,
  perMessage: messages,
  salesDocuments: filesIn(sales).length,
  researchBriefs: filesIn(sales, (file) => file.startsWith('research-brief-')).length,
  researchReports: filesIn(sales, (file) => file.startsWith('research-report-')).length,
  outboxMessages: filesIn(join(workspace, 'outbox')).length,
  batches: filesIn(join(workspace, 'batches')).length,
  taskSets: filesIn(join(workspace, 'task-sets')).length,
  scheduledTasks: existsSync(scheduled)
    ? readFileSync(scheduled, 'utf8').split(/\r?\n/u).filter((line) => /^(?:-|##)/u.test(line)).length : 0,
  largestCsvRows: csvs.length ? csvRows(readFileSync(csvs[0], 'utf8')) : 0,
  pagesRead: pagesReadByStage,
}
const json = `${JSON.stringify(counts, null, 2)}\n`
writeFileSync(join(run, 'counts.json'), json)
process.stdout.write(json)
