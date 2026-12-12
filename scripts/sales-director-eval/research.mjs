// Prints one researcher prompt covering every research brief that has no report yet.
import { loadRun, parseArgs, researcherPrompt, usageExit, waitingBriefs } from './lib.mjs'

const usage = 'node research.mjs --run <dir>'
const args = parseArgs(process.argv.slice(2), usage, { options: ['run'] })
if (!args.run) usageExit(usage)

let run
try {
  ({ run } = loadRun(args.run))
} catch (error) {
  console.error(error.message)
  process.exit(1)
}
const briefs = waitingBriefs(run)
console.log(briefs.length ? researcherPrompt(run, briefs) : 'no briefs waiting')
