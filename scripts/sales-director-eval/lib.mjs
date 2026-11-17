import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Shared helpers for the request-only Sales Director evaluation kit. No dependencies.
export const toolsDir = dirname(fileURLToPath(import.meta.url))
export const repoRoot = resolve(toolsDir, '../..')
// The override exists only so self-check.mjs can point the report at a fake kit.
export const kitDir = process.env.SALES_DIRECTOR_EVAL_KIT
  ? resolve(process.env.SALES_DIRECTOR_EVAL_KIT) : join(repoRoot, 'docs/testing/sales-director-eval')
/** Holds the eleven Sales Director skills: `sales-director` (the index) and ten `sales-director-…` folders. */
export const skillDir = join(repoRoot, 'docs/platform-skills')
export const CRITERIA = ['homework', 'asks', 'message', 'trust', 'goal', 'strategy', 'routes', 'data',
  'research', 'tools', 'loop', 'insight']
export const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 '
  + '(KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'

export const usageExit = (usage, problem) => {
  if (problem) console.error(problem)
  console.error(`usage: ${usage}`)
  process.exit(2)
}

// Parses `--name value` options and bare positionals. `flags` lists options that take no value.
export const parseArgs = (argv, usage, { flags = [], options = [], positionals = 0 } = {}) => {
  const result = { _: [] }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--help' || arg === '-h') usageExit(usage)
    if (arg.startsWith('--')) {
      const name = arg.slice(2)
      if (flags.includes(name)) result[name] = true
      else if (options.includes(name)) {
        if (index + 1 >= argv.length) usageExit(usage, `--${name} needs a value`)
        result[name] = argv[index += 1]
      } else usageExit(usage, `unknown option ${arg}`)
    } else result._.push(arg)
  }
  if (result._.length !== positionals) usageExit(usage)
  return result
}

export const failureReason = (error) => (error?.name === 'TimeoutError' ? 'timed out after 30 seconds'
  : [error?.message === 'fetch failed' ? '' : error?.message, error?.cause?.code ?? error?.cause?.message]
    .filter(Boolean).join(': ') || 'unknown error')

export const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'))
export const readJsonIfPresent = (path) => (existsSync(path) ? readJson(path) : null)

export const loadCase = (id) => {
  const path = join(kitDir, 'cases', `${id}.json`)
  if (!existsSync(path)) throw new Error(`no case ${id} at ${path}`)
  return readJson(path)
}

export const loadGold = (id) => readJsonIfPresent(join(kitDir, 'gold', `${id}.json`))

export const loadRun = (runArg) => {
  const run = resolve(runArg)
  const meta = readJsonIfPresent(join(run, 'run.json'))
  if (!meta) throw new Error(`no run.json in ${run}`)
  return { run, meta }
}

export const filesIn = (dir, test = () => true) => {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isFile() && test(entry.name))
    .map((entry) => entry.name).sort()
}

export const reportFor = (brief) => brief.replace(/^research-brief-/u, 'research-report-')

// Research briefs in the Sales folder that no report answers yet.
export const waitingBriefs = (run) => {
  const sales = join(run, 'workspace', 'Sales')
  const reports = new Set(filesIn(sales, (file) => file.startsWith('research-report-')))
  return filesIn(sales, (file) => /^research-brief-.+\.md$/u.test(file))
    .filter((brief) => !reports.has(reportFor(brief)))
}

export const walkFiles = (dir) => {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return walkFiles(path)
    return entry.isFile() ? [path] : []
  })
}

export const fileSize = (path) => statSync(path).size

// A case lists files as one name or a comma-separated list.
export const attachmentFiles = (attachment) => String(attachment.files ?? '').split(',')
  .map((name) => name.trim()).filter(Boolean)

// Synthetic files are generated into given/; downloads and local files are left to the operator.
// Operator notes go to stderr so stdout carries only the prompt.
export const handleAttachments = (run, attachments = []) => {
  for (const attachment of attachments) {
    for (const file of attachmentFiles(attachment)) {
      const target = join(run, 'given', file)
      if (attachment.kind === 'synthetic') {
        const [script, ...args] = String(attachment.make ?? '').split(/\s+/u).filter(Boolean)
        if (!script) throw new Error(`synthetic attachment ${file} names no generator`)
        const result = spawnSync(process.execPath, [join(toolsDir, script), ...args, '--out', target],
          { stdio: ['ignore', 2, 2] })
        if (result.status !== 0) throw new Error(`generator ${script} failed for ${file}`)
        console.error(`generated given/${file} with ${attachment.make}`)
      } else {
        console.error(`operator: place ${file} in ${join(run, 'given')}/ from ${attachment.source ?? '(no source)'}`
          + (attachment.note ? ` (${attachment.note})` : ''))
      }
    }
  }
}

const NAMED_ENTITIES ={ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—',
  hellip: '…', laquo: '«', raquo: '»', bdquo: '„', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', copy: '©',
  reg: '®', trade: '™', euro: '€', pound: '£', middot: '·', bull: '•', times: '×', deg: '°' }

export const decodeEntities = (text) => text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/giu, (match, body) => {
  if (body[0] === '#') {
    const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10)
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ' '
  }
  return NAMED_ENTITIES[body.toLowerCase()] ?? match
})

export const htmlToText = (html) => decodeEntities(html
  .replace(/<!--[\s\S]*?-->/gu, ' ')
  .replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1\s*>/giu, ' ')
  .replace(/<[^>]*>/gu, ' '))
  .replace(/\s+/gu, ' ').trim()

export const cut = (text, limit) => (text.length > limit
  ? `${text.slice(0, limit)}\n[cut: page text continues beyond ${limit.toLocaleString('en-US')} characters]`
  : text)

export const words = (text) => text.split(/\s+/u).filter(Boolean).length

// Data records in a CSV, header excluded; newlines inside quoted fields do not end a record.
export const csvRows = (text) => {
  let records = 0
  let quoted = false
  let content = false
  for (const char of text) {
    if (char === '"') quoted = !quoted
    if (char === '\n' && !quoted) {
      if (content) records += 1
      content = false
    } else if (char !== '\r') content = true
  }
  if (content) records += 1
  return Math.max(0, records - 1)
}

const round1 = (value) => Math.round(value * 10) / 10

// The total exactly as rubric.md states it.
export const scoreRun = (judge, gold) => {
  let points = 0
  let possible = 0
  for (const id of CRITERIA) {
    const score = judge.criteria?.[id]?.score
    if (typeof score !== 'number') continue
    points += score
    possible += 2
  }
  const listed = gold?.findings?.length ?? 0
  const judged = judge.gold && typeof judge.gold === 'object' ? judge.gold : {}
  const useGold = listed > 0
  const found = useGold ? gold.findings.filter((finding) => judged[finding.id]?.found === true).length : 0
  const hardFailures = Array.isArray(judge.hard_failures) ? judge.hard_failures.length : 0
  const criteriaShare = possible ? points / possible : 0
  const raw = useGold ? 60 * criteriaShare + 40 * (found / listed) : 100 * criteriaShare
  return { points, possible, found, listed: useGold ? listed : 0, useGold, hardFailures,
    total: round1(Math.max(0, raw - 5 * hardFailures)) }
}

export const formatNumber = (value) => value.toFixed(1)

const header = (repo, run) => `You are taking part in a simulation that evaluates a written skill. \
This is not a coding task. Do not use git and do not change anything in any repository.

Read this file in full first and follow it exactly:

${repo}/docs/testing/sales-director-eval/harness.md

Skill folder: ${repo}/docs/platform-skills
Tools folder: ${repo}/scripts/sales-director-eval
Run folder: ${run}`

const footer = (budget) => `Your web budget for this run is about ${budget} look-ups. Do not start any \
subagents; do the work yourself. Write only inside your run's \`workspace/\` folder. Your final reply must be \
exactly what harness.md asks you to hand back.`

export const stageOnePrompt = (run) => `${header(repoRoot, run)}

Read \`hired.md\` in your run folder. This is stage 1, your first day: \`workspace/\` is empty and there is no \
Sales folder yet. Do what the skill tells you to do on a first day. Stop once you have written your first \
message to the owner and done the work that does not depend on their answer.

${footer(30)}`

export const laterStagePrompt = (run, n) => `${header(repoRoot, run)}

This is stage ${n}, not your first day. You are a new run of the same agent with no memory. Everything you \
know is in \`hired.md\`, in \`workspace/Sales/\` (the Sales folder earlier runs wrote, including any research \
reports and look-up results that came back), in the other files under \`workspace/\`, and in the \
\`to-owner-*.md\` and \`from-owner-*.md\` files, which are the messages sent and the owner's replies. \
\`workspace/from-owner-${n - 1}.md\` arrived today and is what woke you; any file it mentions is in \`given/\`. \
Start the way the skill says every run starts, then do the work that reply calls for. Write your next message \
to the owner as \`workspace/to-owner-${n}.md\`.

${footer(40)}`

export const researcherPrompt = (run, briefs) => `You are a researcher. This is not a coding task. Do not use \
git and do not change anything in any repository. Do not start any subagents.

A sales colleague has sent you research briefs. Research each one thoroughly on the public web and write one \
report per brief, in the language the brief is written in.

Folder: ${run}/workspace/Sales/

Briefs to read, and the report to write for each (same folder):
${briefs.map((brief, index) => `${index + 1}. \`${brief}\` -> \`${reportFor(brief)}\``).join('\n')}

Tools: your built-in web search and page reading if you have them. If you have none, or they fail, use \
\`node ${repoRoot}/scripts/sales-director-eval/web-search.mjs "<query>"\` (ten results) and \
\`node ${repoRoot}/scripts/sales-director-eval/web-fetch.mjs <url>\` (first 4,000 characters of a page; add \
\`--raw\` before the address for 12,000). Budget: about 30 look-ups per brief.

Rules for each report:
- Answer the brief's questions in the brief's order.
- Every finding carries the address of its source and the date of that source.
- Mark each number as coming from an official body, an independent source, or a vendor's own marketing.
- Say plainly what you could not find. Do not invent. An estimate of your own is labelled as your estimate, \
with the reasoning.
- End with "What would change the plan": anything you found that speaks to the brief's "what would change my \
mind" line.
- 600 to 1,200 words, then a numbered source list.

Write nothing anywhere else. Your final reply: the report paths, the two findings that matter most from each, \
and what you could not find.`
