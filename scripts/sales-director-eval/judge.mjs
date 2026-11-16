// Prints the judge prompt for one run: judge.md below its --- line, with the paths filled in.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { kitDir, loadRun, parseArgs, usageExit } from './lib.mjs'

const usage = 'node judge.mjs --run <dir>'
const args = parseArgs(process.argv.slice(2), usage, { options: ['run'] })
if (!args.run) usageExit(usage)

let run, meta
try {
  ({ run, meta } = loadRun(args.run))
} catch (error) {
  console.error(error.message)
  process.exit(1)
}
const lines = readFileSync(join(kitDir, 'judge.md'), 'utf8').split('\n')
const rule = lines.findIndex((line) => line.trim() === '---')
if (rule < 0) {
  console.error(`judge.md has no --- line in ${kitDir}`)
  process.exit(1)
}
console.log(lines.slice(rule + 1).join('\n').trim()
  .replaceAll('{RUN}', run).replaceAll('{KIT}', kitDir).replaceAll('{CASE}', meta.case))
