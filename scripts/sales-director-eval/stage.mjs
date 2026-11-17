// Delivers the owner's scripted reply for stage n (n >= 2) and prints the later-stage prompt.
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { handleAttachments, laterStagePrompt, loadCase, loadRun, parseArgs, usageExit, waitingBriefs }
  from './lib.mjs'

const usage = 'node stage.mjs --run <dir> --stage <n>   (n >= 2)'
const args = parseArgs(process.argv.slice(2), usage, { options: ['run', 'stage'] })
const n = Number(args.stage)
if (!args.run || !Number.isInteger(n) || n < 2) usageExit(usage)

const refuse = (message) => {
  console.error(message)
  process.exit(1)
}

let run, meta, testCase
try {
  ({ run, meta } = loadRun(args.run))
  testCase = loadCase(meta.case)
} catch (error) {
  refuse(error.message)
}
const stage = testCase.stages.find((candidate) => candidate.stage === n)
if (!stage) refuse(`case ${testCase.id} has no stage ${n}`)
if (meta.stages.some((done) => done.stage === n)) refuse(`stage ${n} was already started in ${run}`)
const workspace = join(run, 'workspace')
if (!existsSync(join(workspace, `to-owner-${n - 1}.md`))) {
  refuse(`workspace/to-owner-${n - 1}.md does not exist yet; finish stage ${n - 1} first`)
}

writeFileSync(join(workspace, `from-owner-${n - 1}.md`), `${stage.reply.trimEnd()}\n`)
try {
  handleAttachments(run, stage.attachments)
} catch (error) {
  refuse(error.message)
}
meta.stages.push({ stage: n, started: new Date().toISOString() })
writeFileSync(join(run, 'run.json'), `${JSON.stringify(meta, null, 2)}\n`)

if (stage.researchers) {
  const waiting = waitingBriefs(run)
  if (waiting.length) {
    console.error(`this stage expects research reports; ${waiting.length} brief(s) still have none. `
      + `Run research.mjs --run ${run} and let the researcher finish before giving out this prompt.`)
  }
}
console.error(`wrote workspace/from-owner-${n - 1}.md`)
console.log(laterStagePrompt(run, n))
