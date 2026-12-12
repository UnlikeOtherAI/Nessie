// Start and stop the local API the pilot runs against (README "The stack").
//
//   node stack.mjs up --switch on|off     the port is MCP_P6_API_URL's
//   node stack.mjs status
//   node stack.mjs down
//
// The API is the checkout's own process, started the way `pnpm dev:api` starts it, without nodemon:
// `node --env-file-if-exists=../.env --import tsx --import ./src/instrument.ts src/index.ts` from
// <checkout>/api. The database, migrations, the seed and the build are not done here; the runbook
// gives those commands. `--switch on` gives the process NESSIE_MCP_SKILL_EVAL=1, which only a local
// install accepts (api/src/mcp/skill-eval.ts). `off` is what a deployment runs.
//
// The pid and the log go to MCP_P6_OUT_DIR, outside every checkout. The log is the API's own output.
import { openSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { EVAL_SETTING, apiUrl, assertOutsideCheckout, env, fail, sleep } from './lib.mjs'

const SCRIPT = 'stack'
const args = process.argv.slice(2)
const action = args[0]
const value = (flag) => {
  const index = args.indexOf(flag)
  return index === -1 ? undefined : args[index + 1]
}

/** The API's own folder, where the seed and the reset scripts import from. */
const apiDir = () => {
  const dir = env('MCP_P6_API_DIR', resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'))
  const file = join(dir, 'package.json')
  const name = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')).name ?? '') : ''
  if (name !== '@nessie/api') {
    fail(SCRIPT, 'run the copy of this folder at <checkout>/api/scripts/mcp-p6-eval/, or set MCP_P6_API_DIR to '
      + '<checkout>/api', 4)
  }
  return dir
}
const state = () => {
  const root = assertOutsideCheckout(SCRIPT, 'MCP_P6_OUT_DIR', env('MCP_P6_OUT_DIR'))
  mkdirSync(root, { recursive: true })
  return { pidFile: join(root, 'api.pid'), logFile: join(root, 'api.log') }
}
const ready = async () => (await fetch(`${apiUrl()}/api/health/ready`, { signal: AbortSignal.timeout(5_000) })
  .catch(() => null))?.ok === true
const running = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

if (action === 'up') {
  const dir = apiDir()
  const { pidFile, logFile } = state()
  const before = existsSync(pidFile) ? Number(readFileSync(pidFile, 'utf8')) : NaN
  if (Number.isFinite(before) && running(before)) {
    fail(SCRIPT, `the API is already running as pid ${before} (node stack.mjs down stops it)`)
  }
  const switched = value('--switch') === 'on'
  if (!['on', 'off'].includes(value('--switch'))) fail(SCRIPT, 'pass --switch on or --switch off')
  const child = spawn(process.execPath,
    ['--env-file-if-exists=../.env', '--import', 'tsx', '--import', './src/instrument.ts', 'src/index.ts'],
    { cwd: dir, detached: true, stdio: ['ignore', openSync(logFile, 'a'), openSync(logFile, 'a')], windowsHide: true,
      env: { ...process.env, NESSIE_API_HOST: '127.0.0.1', NESSIE_API_PORT: new URL(apiUrl()).port || '80',
        [EVAL_SETTING]: switched ? '1' : '' } })
  child.unref()
  writeFileSync(pidFile, `${child.pid}\n`)
  const startedAt = Date.now()
  while (Date.now() - startedAt < 180_000) {
    if (await ready()) {
      console.log(JSON.stringify({ started: true, pid: child.pid, apiUrl: apiUrl(), switch: switched ? 'on' : 'off',
        logFile }))
      process.exit(0)
    }
    await sleep(2_000)
  }
  if (running(child.pid)) process.kill(child.pid, 'SIGTERM')
  fail(SCRIPT, `the API did not answer GET /api/health/ready on ${apiUrl()} in 180 s; see ${logFile}`, 3)
}

if (action === 'status' || action === 'down') {
  const { pidFile } = state()
  const pid = existsSync(pidFile) ? Number(readFileSync(pidFile, 'utf8')) : NaN
  const alive = Number.isFinite(pid) && running(pid)
  if (action === 'status') {
    console.log(JSON.stringify({ apiUrl: apiUrl(), ready: await ready(), pid: alive ? pid : null, running: alive }))
  } else {
    if (alive) process.kill(pid, 'SIGTERM')
    const until = Date.now() + 60_000
    while (running(pid) && Date.now() < until) await sleep(1_000)
    console.log(JSON.stringify({ stopped: !running(pid), pid: alive ? pid : null }))
  }
  process.exit(0)
}

fail(SCRIPT, 'usage: node stack.mjs up --switch on|off | status | down')
