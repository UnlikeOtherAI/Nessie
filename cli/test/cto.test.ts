import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { reconnect } from '../src/cto/computers.js'
import { doctor } from '../src/cto/doctor.js'
import { nessieOrigin } from '../src/nessie-http.js'
import type { Context } from '../src/cto/api.js'

const team = randomUUID(), project = randomUUID(), organization = randomUUID(), user = randomUUID()
const task = randomUUID(), blocked = randomUUID(), work = randomUUID(), agent = randomUUID()
const board = randomUUID(), channel = randomUUID(), thread = randomUUID(), trigger = randomUUID()
const computer = randomUUID(), event = randomUUID(), message = randomUUID(), secret = randomUUID()
const target = ['--team', team, '--project', project]
const pair = ['--team', team, '--computer', computer]
const start = ['start', ...target, '--ticket', task, '--trigger', trigger]
test('only Nessie Cloud and literal development loopback origins are admitted', () => {
  assert.equal(nessieOrigin(), 'https://api.nessie.works')
  assert.equal(nessieOrigin('http://127.0.0.1:5454/'), 'http://127.0.0.1:5454')
  for (const origin of ['https://example.test', 'http://localhost', 'http://api.nessie.works',
    'https://api.nessie.works.example.test', 'https://api.nessie.works/elsewhere']) {
    assert.throws(() => nessieOrigin(origin))
  }
})
const testApi = async () => {
  const home = await mkdtemp(join(tmpdir(), 'nessie-cto-'))
  const calls: string[] = []
  let picked = false, launches = 0, resumed = false
  const proof = randomUUID()
  const challenge = { nonce: randomUUID(), proof, expires: Date.now() + 600000 }
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const body = raw ? JSON.parse(raw) : {}
    const path = req.url!.slice(5)
    calls.push(req.method + ' ' + path)
    const ok = (data: unknown, meta?: unknown) => res.end(JSON.stringify({ data, meta }))
    const fail = () => { res.writeHead(403); res.end(secret) }
    if (req.headers.authorization !== 'Bearer ' + secret) return fail()
    if (path === 'auth/me') return ok({ user: { id: user }, context: { teamId: team, organizationId: organization } })
    if (path === 'v1/tasks/projects') return ok([{ id: project, organizationId: organization, name: 'Fixture' }])
    if (path === 'v1/tasks/projects/' + project + '/boards') return ok([{ id: board, projectId: project }])
    if (path === 'v1/messaging/channels?teamId=' + team) return ok([{ id: channel, label: 'Project', type: 'standard',
      scope: 'project', projectId: project, teamId: team, viewerIsMember: true, defaultThreadId: thread }])
    if (path === 'v1/agents?scope=all') return ok([{ id: agent, name: 'CTO', channelIds: [channel] }])
    if (path === 'v1/messaging/threads/' + thread + '/messages') {
      assert.deepEqual(body.agentMentions, [{ type: 'agent', agentId: agent }])
      assert.equal(body.clientMessageId, message)
      return ok({ message: { id: message, content: body.content, threadId: thread } })
    }
    if (path.startsWith('v1/tasks/search?boardId=' + board)) {
      const more = !path.includes('cursor=page%2B2')
      return ok([{ id: more ? blocked : task, projectId: project }], { hasMore: more, nextCursor: more ? 'page+2' : null })
    }
    if (path === 'v1/executors/dev/work?limit=100') return ok({ items: picked
      ? [{ taskId: task, project: { id: project }, sessions: [{ id: thread, source: 't3',
        machine: { id: computer }, lineage: { workId: work, active: true }, state: 'working' }] }]
      : [], nextCursor: null })
    for (const id of [task, blocked]) {
      const ticket = 'v1/tasks/' + id
      if (path === ticket) return ok({ id, projectId: project, boardPlacement: { boardId: board },
        status: 'assigned', archivedAt: null, dependencies: id === task ? [] : [{ id: task, status: 'assigned' }],
        blocking: [], assigneeAgentId: agent })
      if (path === ticket + '/work') return ok({ viewerCanEditBoard: true, records: picked
        ? [{ id: work, status: 'active', endedAt: null, goalEnabled: true, startedByEventId: event }] : [],
      startableAssignmentTriggers: picked ? [] : [{ id: trigger }] })
    }
    const launch = 'v1/tasks/' + task + '/work/start/' + trigger
    if (path === launch + '/confirmation') return ok({ confirmation: challenge, preview: { title: 'Review one', evals: [] } })
    if (path === launch) {
      assert.deepEqual(body, challenge)
      if (!picked) { picked = true; launches++; res.destroy(); return }
      return ok({ eventId: event })
    }
    if (path === 'v1/tasks/goals/ticket_work/' + work) {
      if (req.method === 'POST') { assert.deepEqual(body, { revision: 7, action: 'resume' }); resumed = true }
      return ok({ owner: { kind: 'ticket_work', id: work }, revision: 7, canResume: !resumed, state: resumed ? 'active' : 'paused' })
    }
    const windows = { id: computer, status: 'offline', pairedByViewer: true,
      platformFacts: { platform: { os: 'windows' }, supervisor: 'desktop' } }
    if (path === 'v1/executors') return ok([windows])
    if (path === 'v1/executors/' + computer) return ok(windows)
    if (path.startsWith('v1/executors/' + computer + '/agents?')) {
      const more = !path.includes('cursor=')
      return ok([{ agentId: more ? agent : user, assigned: true, manageDevWork: false, allowedOperationKeys: [] }],
        { hasMore: more, nextCursor: more ? 'more' : null })
    }
    if (path === 'v1/executors/dev/environments') return ok({ environments: [
      { id: work, machineId: computer, state: 'connected', agents: [{ id: user }, { id: agent }] },
      { id: task, machineId: null, state: 'connected', agents: [{ id: user }] },
    ] })
    if (path === 'v1/executors/dev/machines/t3-connect') return ok([])
    if (path.endsWith('/t3-sessions/redirect')) {
      res.writeHead(307, { location: '/api/never-follow' })
      res.end()
      return
    }
    if (path === 'v1/executors/dev/machines/t3-sessions?executorId=' + computer) return ok([{ executorId: computer,
      snapshot: { rows: [{ id: thread, running: false, status: 'input' }] } }])
    if (path === 'v1/executors/' + computer + '/t3-sessions/' + thread) return ok({ threadId: thread,
      executorId: computer, bridgeReady: true, runs: [{ status: 'completed' }],
      runtimeRequests: [{ id: 'pending', status: 'pending', kind: 'user_input' },
        { id: 'old', status: 'answered', kind: 'user_input' }, { id: 'other', status: 'pending', kind: 'secret', value: proof }],
      items: [{ sourceThreadId: thread, item: { type: 'user_input_request', requestId: 'pending',
        questions: [{ question: 'Which board?' }] } }] })
    return fail()
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const api = 'http://127.0.0.1:' + address.port
  const cli = async (args: string[], code = 0, input = '') => {
    const compiled = process.env.NESSIE_TEST_COMPILED === '1'
    const entry = fileURLToPath(new URL(compiled ? '../dist/index.js' : '../src/index.ts', import.meta.url))
    const child = spawn(process.execPath, [...(compiled ? [] : ['--import', 'tsx']), entry, 'cto', ...args, '--json'],
      { env: { ...process.env, HOME: home, USERPROFILE: home, NESSIE_CTO_SESSION: secret, NESSIE_CTO_API: api,
        NESSIE_CLI_SENTRY_DSN: '' }, windowsHide: true })
    let out = '', err = ''
    child.stdout.on('data', c => { out += c })
    child.stderr.on('data', c => { err += c })
    child.stdin.end(input)
    const status = await new Promise(resolve => child.on('close', resolve))
    for (const value of [secret, proof]) assert.ok(!(out + err).includes(value))
    assert.equal(status, code, args[0] + ' ' + out + err)
    return JSON.parse(out).result
  }
  return { cli, calls, launches: () => launches, close: async () => {
    server.close()
    await rm(home, { recursive: true, force: true })
  } }
}

// Each scenario launches the real CLI repeatedly, including cold Node starts on Windows.
test('team, paginated backlog, binding, idempotent message and dry runs', async t => {
  const { cli, calls, close } = await testApi()
  t.after(close)
  await cli(['inspect', '--team', randomUUID(), '--project', project], 1)
  assert.deepEqual(calls, ['GET auth/me'])
  assert.equal((await cli(['context'])).team, team)
  assert.equal((await cli(['inspect', ...target])).rooms[0].agents[0].id, agent)
  assert.deepEqual((await cli(['backlog', ...target])).ready, [task])
  const send = ['message', ...target, '--channel', channel, '--request', message, '--agent']
  await cli([...send, randomUUID(), '--yes'], 1, 'Plan')
  await cli([...send, agent, '--dry-run'], 0, 'Plan')
  assert.ok(calls.every(call => call.startsWith('GET')))
  assert.equal((await cli([...send, agent, '--yes'], 0, 'Plan')).messageId, message)
})

test('lost response retries one signed event, exact pickup, guarded Goal resume', async t => {
  const { cli, calls, close, launches } = await testApi()
  t.after(close)
  await cli(start, 1)
  await cli([...start, '--dry-run', '--confirm', 'invalid'], 1)
  const { review } = await cli([...start, '--dry-run'])
  await cli([...start, '--confirm', review], 1)
  assert.equal((await cli([...start, '--confirm', review])).eventId, event)
  assert.equal(launches(), 1)
  assert.equal(calls.filter(c => c.endsWith('/confirmation')).length, 1)
  const verify = ['receipt', ...target, '--ticket', task, '--event']
  assert.equal((await cli([...verify, randomUUID()], 2)).verified, false)
  assert.equal((await cli([...verify, event])).writerActive, true)
  const resume = ['resume', ...target, '--ticket', task, '--work', work]
  assert.equal((await cli([...resume, '--dry-run'])).revision, 7)
  await cli([...resume, '--yes', '--revision', '6'], 1)
  assert.equal((await cli([...resume, '--yes', '--revision', '7'])).state, 'active')
})

test('pending even after completion, private payload omitted and Windows requires the owner', async t => {
  const { cli, calls, close } = await testApi()
  t.after(close)
  const report = await cli(['doctor', ...pair, '--agent', agent])
  assert.equal(report.storedComputerGrants.length, 2)
  assert.equal(report.environments.length, 1)
  assert.equal(report.environments[0].visibleTicketGrants[0].otherAgent, true)
  assert.equal(report.environments[0].agentGrant, 'granted')
  assert.equal(report.t3ConnectReported, false)
  assert.equal(report.capacity, null)
  assert.equal((await cli(['sessions', ...pair]))[0].threads[0].status, 'input')
  const q = await cli(['questions', ...pair, '--thread', thread])
  assert.equal(q.pending.length, 2)
  assert.deepEqual(q.pending[0].questions, ['Which board?'])
  await cli(['questions', ...pair, '--thread', 'missing'], 1)
  await cli(['questions', ...pair, '--thread', 'redirect'], 1)
  assert.ok(!calls.includes('GET never-follow'))
  assert.match((await cli(['reconnect', ...pair, '--yes'], 2)).next, /interactively/)
  assert.ok(calls.every(call => call.startsWith('GET')))
})

test('missing Dev visibility and a listed-only local policy never imply ticket authority', async () => {
  const scope = { api: { origin: 'https://fixture.invalid', page: async () => { throw new Error() },
    read: async (path: string) => {
      if (path !== 'v1/executors') throw new Error()
      return [{ id: computer, status: 'online', pairedByViewer: true,
        platformFacts: { platform: { os: 'macos', architecture: 'x64' } } }]
    } } } as unknown as Context
  const result = await doctor(scope, computer, agent, true, async (_file, args) => {
    assert.deepEqual(args, ['access', 'show', '--team', computer, '--json'])
    return JSON.stringify({ executorId: computer, apiBaseUrl: scope.api.origin, mcpPolicy: { mode: 'listed' },
      localApps: [{ name: 't3-code', installed: true, enabled: false }], unrelated: secret })
  })
  assert.equal(result.environments, null)
  assert.equal(result.localPolicy?.restriction, 'listed_only')
  assert.ok(result.checks.some(c => c.includes('darwin-x64')))
  assert.ok(!JSON.stringify(result).includes(secret))
})

test('Linux starts the exact stopped service without unpausing or re-pairing', async () => {
  const c = { id: computer, status: 'offline', pairedByViewer: true,
    platformFacts: { platform: { os: 'linux' }, supervisor: 'service' } }
  const scope = { api: { origin: 'https://fixture.invalid', read: async (path: string) =>
    path === 'v1/executors' ? [c] : c } } as unknown as Context
  const actions: string[][] = []
  const exec = async (file: string, args: string[]) => {
    actions.push([file, ...args])
    if (args[0] === 'status') return 'team ' + computer + ': active=inactive enabled=enabled autorestart=on'
    if (args[0] === 'team-names') return JSON.stringify({ teams: [{ executorId: computer, apiBaseUrl: scope.api.origin }] })
    c.status = 'online'
    return ''
  }
  await reconnect(scope, computer, false, false, 'linux', exec)
  assert.equal(actions.length, 1)
  assert.equal((await reconnect(scope, computer, true, false, 'linux', exec)).status, 'online')
  assert.deepEqual(actions.at(-1), ['systemctl', '--user', 'start', 'nessie-executor@' + computer + '.service'])
  await reconnect(scope, computer, true, true, 'linux', exec)
  assert.equal(actions.length, 4)
})
