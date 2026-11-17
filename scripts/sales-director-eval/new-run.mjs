// Creates a run folder for one case and prints the stage-1 prompt (operator notes go to stderr).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  attachmentFiles, handleAttachments, loadCase, parseArgs, repoRoot, stageOnePrompt, usageExit,
} from './lib.mjs'

const usage = 'node new-run.mjs --case <id> --runs <dir> --model <label> [--researcher <label>] [--name <run name>]'
const args = parseArgs(process.argv.slice(2), usage, { options: ['case', 'runs', 'model', 'researcher', 'name'] })
if (!args.case || !args.runs || !args.model) usageExit(usage, '--case, --runs and --model are required')

let testCase
try {
  testCase = loadCase(args.case)
} catch (error) {
  usageExit(usage, error.message)
}
const name = args.name ?? `${args.case}-${args.model}`.replace(/[^\w.-]+/gu, '-')
if (!name || name.includes('/') || name === '.' || name === '..') usageExit(usage, `unusable run name ${name}`)
const run = resolve(args.runs, name)
if (existsSync(run)) {
  console.error(`refusing to overwrite ${run}; pick another --name`)
  process.exit(1)
}

mkdirSync(join(run, 'given'), { recursive: true })
mkdirSync(join(run, 'workspace'))

const attached = (testCase.attachments ?? []).flatMap(attachmentFiles)
const hired = `# Your run

**Business:** ${testCase.business} (${testCase.url})
**Who wrote to you:** ${testCase.who}
**Research (mcp_research_*):** ${testCase.research ? 'switched on and granted to you.' : 'not switched on for you.'}
**CRM tools:** not granted.

## What they wrote

"${testCase.opening}"

## Attached

${attached.length ? attached.map((file) => `\`given/${file}\``).join('\n') : 'Nothing.'}
`
writeFileSync(join(run, 'hired.md'), hired)
// The agent under test gets the instructions the hired agent has in the product, not a paraphrase.
const instructionSource = readFileSync(
  join(repoRoot, 'packages/team-admin/src/recruits/sales-director-instructions.ts'), 'utf8')
const instructionText = (name) => instructionSource.match(new RegExp(`${name} = \`([\\s\\S]*?)\`\\n`))?.[1]
const instructions = instructionText('SALES_DIRECTOR_INSTRUCTIONS')
if (!instructions) throw new Error('The Sales Director instructions could not be read.')
writeFileSync(join(run, 'instructions.md'),
  `${instructions}\n\n${instructionText('SALES_DIRECTOR_PERSONALITY') ?? ''}\n`)
const now = new Date().toISOString()
writeFileSync(join(run, 'run.json'), `${JSON.stringify({ case: testCase.id, model: args.model,
  researcher: args.researcher ?? null, created: now, stages: [{ stage: 1, started: now }] }, null, 2)}\n`)

try {
  handleAttachments(run, testCase.attachments)
} catch (error) {
  console.error(error.message)
  process.exit(1)
}
console.error(`created ${run}`)
console.log(stageOnePrompt(run))
