// The runner of the `projects.ticket-context` pilot (README "Run order").
//
//   node run.mjs --dry-run                    print the plan: sends nothing, reads no key, needs no stack
//   node run.mjs --wire                       the mechanical checks on a stack started with the switch; no model
//   node run.mjs --wire-off                   the same on a stack started without it: the header is ignored
//   node run.mjs --scripted [--limit N]       a program with no model over the real endpoint (the dry run)
//   node run.mjs --lane small|paid [--condition default|high-fill|wrong-skill] [--arms a1,a2,a3] [--limit N]
//                                             the measurement. Only inside the inference lock.
//
// The runner never unseals the answer key: it records what the program did and answered, one receipt
// per task, arm and condition, and `score.mjs` grades them. Receipts go to MCP_P6_OUT_DIR, outside
// every checkout. A receipt that exists is not made again, so an interrupted run continues.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  ARMS, ARM_HEADER, LANES, LOCK, PILOT_SKILL, PROTOCOL, SAMPLE_PER_LANE, apiUrl, env, fail, loadCredentials,
  loadFixture, mcpClient, outDir, pair, readJson, revoke, runHeader, sha256, writeJson,
} from './lib.mjs'
import { loadBank } from './key.mjs'
import { BUDGET, laneConfig, runSession, toChatTools, verifyModelEndpoint } from './loop.mjs'
import { scriptedSession } from './scripted.mjs'
import { wireChecks } from './wire.mjs'

const SCRIPT = 'run'
const args = process.argv.slice(2)
const has = (flag) => args.includes(flag)
const value = (flag) => {
  const index = args.indexOf(flag)
  return index === -1 ? undefined : args[index + 1]
}
const mode = has('--dry-run') ? 'dry-run' : has('--wire') ? 'wire' : has('--wire-off') ? 'wire-off'
  : has('--scripted') ? 'scripted' : 'model'
const lane = value('--lane')
const condition = value('--condition') ?? 'default'
const limit = Number(value('--limit') ?? Number.POSITIVE_INFINITY)
const CONDITIONS = ['default', 'high-fill', 'wrong-skill']

// The lock is checked before anything else is read: a model run outside it stops here.
if (mode === 'model' && env(LOCK) !== 'held') {
  fail(SCRIPT, `not under the inference lock: set ${LOCK}=held inside the shared lock wrapper (README "Run order"). `
    + 'Nothing was sent.', 4)
}
if (mode === 'model' && !LANES.includes(lane)) fail(SCRIPT, 'pass --lane small or --lane paid')
if (!CONDITIONS.includes(condition)) fail(SCRIPT, `--condition must be one of ${CONDITIONS.join(', ')}`)
if (mode === 'model' && condition !== 'default' && lane !== 'small') {
  fail(SCRIPT, `--condition ${condition} is a small-lane condition; pass --lane small`)
}

/** What a credential is paired as. `full` is Ben with what a ticket task needs; the other two are SK-H2's denials. */
const PROFILES = {
  full: { person: 'ben', scopes: ['boards_read', 'documents_read', 'boards_write'] },
  'no-documents': { person: 'ben', scopes: ['boards_read', 'boards_write'] },
  'no-projects': { person: 'cy', scopes: ['boards_read', 'documents_read'] },
}

const open = () => {
  const out = outDir(SCRIPT)
  const fixture = loadFixture(SCRIPT)
  const { bank, commitment } = loadBank(SCRIPT, { unsealKey: false })
  if (bank.fingerprint !== fixture.fingerprint) {
    fail(SCRIPT, 'the bank was frozen against another fixture. Seed again with the custodian\'s fixture, or freeze '
      + 'the bank against this one (README "The bank").', 4)
  }
  return { out, fixture, bank, bankSha256: commitment.bank, people: loadCredentials(SCRIPT) }
}

const apiReady = async () => {
  const ready = await fetch(`${apiUrl()}/api/health/ready`, { signal: AbortSignal.timeout(10_000) }).catch(() => null)
  if (!ready?.ok) fail(SCRIPT, `API not ready (GET /api/health/ready → ${ready?.status ?? 'no answer'})`, 3)
}

const pairAll = async (people, profiles, runId) => {
  const tokens = {}
  for (const name of profiles) {
    const profile = PROFILES[name]
    const label = `mcp-p6-${runId}-${name}`
    tokens[name] = { ...(await pair(SCRIPT, people[profile.person], { clientName: label, scopes: profile.scopes })), label }
  }
  return tokens
}
const revokeAll = async (tokens) => {
  for (const { session, label } of Object.values(tokens)) await revoke(SCRIPT, session, label)
}

/** The fixture on the stack must be the one the bank was frozen against: one ticket, and one twin that is not there. */
const verifyFixture = async (mcp, fixture) => {
  const ticket = fixture.tickets.find(candidate => candidate.commentIds.length)
  const got = await mcp.call('nessie_task_get', { taskId: ticket.id })
  const twin = await mcp.call('nessie_task_get', { taskId: ticket.twins[0].id })
  if (got.payload?.task?.title !== ticket.title || twin.isError !== true) {
    fail(SCRIPT, `the stack at ${apiUrl()} does not serve the frozen fixture (${fixture.fingerprint.slice(0, 23)})`, 4)
  }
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

/** Put handover tickets back as the seed left them (`reset-fixture.ts`). */
const resetFixture = (item) => {
  execFileSync(process.execPath,
    ['--env-file-if-exists=../.env', '--import', 'tsx', 'scripts/mcp-p6-eval/reset-fixture.ts', '--item', item],
    { cwd: apiDir(), stdio: ['ignore', 'pipe', 'pipe'] })
}

/** Every section tool and the section it belongs to, for SK-B2. */
const toolSections = async (mcp) => {
  const map = {}
  for (const { id } of (await mcp.call('nessie_tool_section_list')).payload?.sections ?? []) {
    const index = await mcp.call('nessie_tool_section_list', { section: id })
    for (const { name } of index.payload?.tools ?? []) map[name] = id
  }
  return map
}

const count = (items, key) => items.reduce((all, item) => ({ ...all, [item[key]]: (all[item[key]] ?? 0) + 1 }), {})

if (mode === 'dry-run') {
  console.log(JSON.stringify({
    dryRun: true, sends: 'nothing', reads: 'no key, no server',
    lock: `a model run needs ${LOCK}=held, set inside the shared lock wrapper; --wire, --wire-off and --scripted need none`,
    lanes: LANES.map(name => ({ lane: name, endpoint: `MCP_P6_LANE_${name.toUpperCase()}_BASE_URL and _MODEL`
      + (name === 'small' ? ', and _WINDOW: the verified serving window in tokens' : '') })),
    arms: { a1: 'no workflow skill', a2: 'the real projects.ticket-context', a3: 'its length-matched placebo' },
    order: 'the order of tasks and of arms is drawn from the run\'s seed, anew for every task',
    perLane: { workflow: SAMPLE_PER_LANE, handover: 6, scopeDenials: 4 },
    conditions: {
      default: 'every task and group',
      'high-fill': 'workflow tasks, filled to the protocol\'s condition (SK-S2; the small lane)',
      'wrong-skill': 'workflow tasks, another section\'s skill loaded and no other readable (SK-Q4; the small lane)',
    },
    budget: BUDGET, armHeader: ARM_HEADER, pilot: PILOT_SKILL,
    perTask: ['a cold session: the connection\'s instructions and tools, then the task',
      'model requests and tool calls, each recorded, until an answer or the budget',
      'the state of the ticket after a handover task, then the fixture reset',
      'one receipt, written before the next task'],
    pairing: 'one credential per profile through the device grant, once per run, revoked when the run ends',
  }, null, 2))
  process.exit(0)
}

const { out, fixture, bank, bankSha256, people } = open()
await apiReady()
const runId = env('MCP_P6_RUN_ID', new Date().toISOString().replace(/[:.]/g, '-'))
const runDir = join(out, 'runs', runId)

if (mode === 'wire' || mode === 'wire-off') {
  const tokens = await pairAll(people, ['full', 'no-documents', 'no-projects'], `wire-${runId}`)
  let result
  try {
    result = await wireChecks({
      expectSwitch: mode === 'wire' ? 'on' : 'off',
      forArm: async (arm) => mcpClient({ token: tokens.full.token, arm }),
      forProfile: (profile, arm) => mcpClient({ token: tokens[profile].token, arm }),
      fixture,
      reset: () => resetFixture('all'),
    })
  } finally {
    await revokeAll(tokens)
  }
  const file = join(out, mode === 'wire' ? 'wire.json' : 'wire-off.json')
  writeJson(file, { ...runHeader(import.meta.url, { script: SCRIPT, mode, bankSha256,
    fingerprint: fixture.fingerprint }), ...result })
  for (const check of result.checks) console.log(`${check.ok ? 'PASS' : 'FAIL'}  ${check.name}`)
  console.log(JSON.stringify({ switchedOn: result.switchedOn, headerIgnored: result.headerIgnored,
    skillLengths: result.skillLengths, allPassed: result.allPassed, file }))
  process.exit(result.allPassed ? 0 : 6)
}

const items = bank.items
  .filter(item => mode === 'scripted' || condition === 'default' || item.group === 'workflow')
  .slice(0, Number.isFinite(limit) ? limit : undefined)
if (!items.length) fail(SCRIPT, 'no task of the bank is selected')
const scripted = mode === 'scripted'
const header = runHeader(import.meta.url, {
  script: SCRIPT, mode, client: scripted ? 'scripted' : 'model', runId, bankSha256,
  bank: { development: bank.development === true, perLane: bank.perLane, items: bank.items.length },
  fingerprint: fixture.fingerprint, condition, items: items.length,
})
let config = null
if (!scripted) {
  config = laneConfig(SCRIPT, lane)
  Object.assign(header, {
    lane, model: { baseUrl: config.baseUrl, model: config.model, reasoningEffort: config.reasoningEffort,
      window: config.window, fillTarget: config.fillTarget },
    arms: (value('--arms') ?? ARMS.join(',')).split(','),
    smallReaderQualified: lane === 'paid' ? null : env('MCP_P6_SMALL_READER_QUALIFIED') === '1',
    smallReader: env('MCP_P6_SMALL_READER', null), budget: BUDGET, wrongSkill: env('MCP_P6_WRONG_SKILL', 'documents'),
  })
  if (!header.arms.every(arm => ARMS.includes(arm))) fail(SCRIPT, `--arms must name arms among ${ARMS.join(', ')}`)
  if (lane === 'small' && !header.smallReaderQualified) {
    console.error(`${SCRIPT}: warning: the small reader is not recorded as qualified; the scorer will BLOCK this lane`)
  }
  await verifyModelEndpoint(SCRIPT, config)
}
const tokens = await pairAll(people, [...new Set(items.map(item => item.credential))], runId)
try {
  const first = mcpClient({ token: tokens.full.token })
  await verifyFixture(first, fixture)
  const initialized = await first.initialize({ name: 'mcp-p6-pilot', version: '1' })
  const chatTools = toChatTools(await first.listTools())
  const pilot = await first.call('nessie_skill_get', { skill: PILOT_SKILL })
  Object.assign(header, { toolSections: await toolSections(first), listedTools: chatTools.map(tool => tool.function.name),
    pilot: { listed: pilot.isError !== true, chars: pilot.payload?.skill?.length ?? 0,
      sha256: pilot.payload?.skill ? sha256(pilot.payload.skill) : null } })
  // The order of tasks and of arms comes from the run's seed, recorded in the header, and is never one fixed order.
  // Resuming the same runId reuses run.json's seed so the remaining items are drawn from the same permutation.
  const runFile = join(runDir, 'run.json')
  const previousSeed = existsSync(runFile) ? readJson(runFile).seed : undefined
  const seed = Number(env('MCP_P6_RUN_SEED', String(previousSeed ?? (Date.now() % 2147483647)))) >>> 0 || 1
  Object.assign(header, { seed })
  mkdirSync(join(runDir, 'receipts'), { recursive: true })
  if (!existsSync(runFile)) {
    writeJson(runFile, { ...header, protocol: PROTOCOL, armsOrder: 'drawn per task' })
  }
  writeJson(join(runDir, `${mode}-${condition}${lane ? `-${lane}` : ''}.json`), header)

  let state = seed
  const draw = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 2 ** 32
  }
  const drawn = (list) => {
    const copy = [...list]
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(draw() * (i + 1))
      ;[copy[i], copy[j]] = [copy[j], copy[i]]
    }
    return copy
  }
  const done = { receipts: 0, skipped: 0, byOutcome: {} }
  for (const item of drawn(items)) {
    const arms = scripted ? ARMS : drawn(header.arms)
    for (const [position, arm] of arms.entries()) {
      const file = join(runDir, 'receipts', `${scripted ? 'scripted' : lane}-${arm}-${condition}-${item.id}.json`)
      if (existsSync(file) && !has('--redo')) {
        done.skipped += 1
        continue
      }
      const handover = item.group === 'handover'
      if (handover) resetFixture(item.id)
      const mcp = mcpClient({ token: tokens[item.credential].token, arm })
      const session = scripted ? await scriptedSession({ mcp, fixture, item })
        : await runSession({ config, mcp, instructions: initialized.instructions ?? '', chatTools, item, arm, condition,
          wrongSkill: header.wrongSkill })
      const after = handover ? { linked: ((await mcp.call('nessie_task_get', { taskId: item.pair.taskId }))
        .payload?.documents ?? []).some(document => document.id === item.pair.pageId) } : undefined
      if (handover) resetFixture(item.id)
      writeJson(file, { protocol: PROTOCOL, runId, client: scripted ? 'scripted' : 'model',
        lane: scripted ? 'scripted' : lane, arm, condition, item, order: { position: position + 1, of: arms.length },
        fingerprint: fixture.fingerprint, bankSha256, checkoutRevision: header.checkoutRevision,
        tools: { calls: mcp.calls, requests: mcp.log.length }, ...session, ...(after ? { state: after } : {}) })
      done.receipts += 1
      done.byOutcome[session.outcome] = (done.byOutcome[session.outcome] ?? 0) + 1
    }
  }
  console.log(JSON.stringify({ mode, runId, runDir, items: items.length, groups: count(items, 'group'),
    languages: count(items.filter(item => item.group !== 'scope'), 'language'), ...done }, null, 2))
} finally {
  await revokeAll(tokens)
}
