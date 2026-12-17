import { devWorkDetails } from './work-data'
import type { BuildWorker, DevBuild, DevBuildReport } from '@nessie/schemas'

const GiB = 1024 ** 3
const start = Date.now() - 5 * 3600_000 - 12 * 60_000
const id = (n: number) => 'job_' + String(n).padStart(32, '0')
const requested = new Set<string>()
const ticketId = '10000000-0000-4000-8000-000000000002'
const assistant = '33333333-0000-4000-8000-000000000013'
const channel = '33333333-0000-4000-8000-000000000014'
export let question = ''

export const answerBuilds = (url: string, init: RequestInit | undefined, params: URLSearchParams) => {
  if (url === '/api/v1/messaging/personal-assistant/bootstrap') {
    return { data: { agent: { id: assistant, name: 'Personal Assistant' }, channel: { id: channel, type: 'dm' } } }
  }
  if (url === '/api/v1/agents/' + assistant + '/conversations') {
    const body = JSON.parse(String(init?.body))
    if (body.channelId !== channel || !body.clientMessageId) throw new Error('Missing assistant context')
    question = body.message
    return { data: { conversation: { id: assistant, channel: { id: channel } } } }
  }
  const root = '/api/v1/executors/dev/builds'
  const scenario = params.get('builds')
  const ticket = scenario === 'revisions' && url === '/api/v1/executors/dev/work/' + ticketId
  if (!ticket && !url.startsWith(root)) return undefined
  const now = Date.now()
  const target = ticket ? '' : url.slice(root.length + 1)
  if (target.endsWith('/stop')) {
    const body = JSON.parse(String(init?.body))
    const key = target.slice(0, -'/stop'.length)
    if (!body.confirmed || !body.proof || requested.has(key)) throw new Error('Duplicate or invalid confirmation')
    if (scenario === 'changed') return { data: { result: 'changed' } }
    requested.add(key)
    return { data: { result: 'requested' } }
  }
  const worker: BuildWorker = {
    id: 'mch_' + '1'.repeat(32), label: 'Studio Mac', executorId: '11111111-0000-4000-8000-000000000001',
    visibleBuilds: 2, state: 'ready', reportedAt: now, ceiling: { cpu: 16, memory: 32 * GiB }, free: { cpu: 6, memory: 10 * GiB },
    reserved: { cpu: 10, memory: 22 * GiB }, advisory: true,
  }
  const workers: BuildWorker[] = [worker, { ...worker, id: 'mch_' + '2'.repeat(32), visibleBuilds: 0, label: 'Maxis', state: 'draining', free: null,
    reserved: { cpu: 0, memory: 0 }, executorId: '11111111-0000-4000-8000-000000000002' },
  { ...worker, id: 'mch_' + '3'.repeat(32), visibleBuilds: null, label: 'Linux', executorId: null, state: 'silent', reportedAt: now - 360_000, free: null, reserved: null }]
  const build = (n: number, cpu: number, memory: number): DevBuild => ({
    projectId: '11111111-0000-4000-8000-000000000003', attempt: null, sessionId: null, outcome: null,
    currentStep: n === 3 ? null : 2, stepOffset: 0, stepCount: n === 3 ? 0 : 2, reviewable: Boolean(target && scenario !== 'readonly'),
    id: id(n), name: n === 1 ? 'api-test-agents' : 'desktop-bundle', project: 'Nessie', machineId: worker.id,
    createdAt: start - 40_000, startedAt: start, phase: 'executing', sign: n === 1 ? 'idle' : 'running',
    observedAt: now, reportedAt: now, lastStepChangeAt: start + 50_000, exitedAt: null, releasedAt: null,
    reserved: { cpu: n === 1 ? 2 : 8, memory: (n === 1 ? 6 : 16) * GiB }, cpu, memory, cpuMs: null,
    processes: 3, history: Array.from({ length: 13 }, (_, i) => ({ at: now - (12 - i) * 5000,
      cpu: cpu ? cpu - i % 3 : 0, memory })), quiet: n === 1,
    quietSeconds: n === 1 ? 1560 : null, uncertain: false, requested: false, released: false,
    cleanup: 'not_started', steps: [{ name: 'install', status: 'succeeded', start, end: start + 50_000 },
      { name: n === 1 ? 'test' : 'bundle', status: 'running', start: start + 50_000, end: null }],
    reasons: [], subscription: false, stop: target && scenario !== 'readonly' ? { observedAt: now, proof: 'fixture' } : null,
  })
  const jobs: DevBuild[] = [build(1, 0, 1.1 * GiB), build(2, 7.6, 11.4 * GiB), {
    ...build(3, 0, 0), name: 'linux-check', machineId: null, phase: 'queued' as const, sign: 'blocked' as const,
    cpu: null, memory: null, history: [], steps: [], reportedAt: null, lastStepChangeAt: null, processes: null,
    startedAt: null, reasons: [{ kind: 'size' as const, permanent: true }],
  }]
  if (scenario === 'revisions') {
    const running = jobs[1]!
    running.projectId = devWorkDetails[ticketId]!.project.id
    running.revision = { taskId: ticketId, head: 'a'.repeat(40), snapshotId: 'b'.repeat(64),
      role: 'implementer', status: 'missing' }
    const check: DevBuild = { ...running, id: id(4), name: 'browser-verifier', phase: 'finished',
      sign: 'finished', outcome: 'succeeded', cleanup: 'released', released: true, releasedAt: now - 1000,
      stop: null, revision: { ...running.revision, checkId: 'browser', role: 'verifier', status: 'historical',
        artifacts: [{ digest: 'c'.repeat(64), kind: 'test_report', size: 1024 }] } }
    if (ticket || target === check.id) jobs.push(check)
  }
  if (scenario === 'withheld') {
    worker.free = worker.reserved = null
    const active = jobs[1]!
    active.name = 'x'.repeat(80)
    active.stepOffset = 10
    active.currentStep = 42
    active.stepCount = 100
    active.steps = Array.from({ length: 32 }, (_, n) => n === 31
      ? { ...active.steps[1]!, name: '' } : { ...active.steps[0]!, name: 'x'.repeat(80) })
    jobs.push({ ...active, id: id(4), name: 'released-check', released: true, phase: 'finished', sign: 'finished' })
  }
  for (const job of jobs.filter(j => requested.has(j.id))) {
    job.sign = 'stopping'
    job.requested = true
    job.stop = null
  }
  const connected = params.get('state') !== 'first' && scenario !== 'none' && scenario !== 'restricted'
  const data: DevBuildReport = { status: connected ? 'partial' : scenario === 'restricted' ? 'restricted' : 'unconfigured', observedAt: now,
    workers: connected ? workers : [], jobs: connected ? jobs.filter(j => !target || j.id === target) : [] }
  if (!ticket) return { data }
  return { data: { ...devWorkDetails[ticketId], builds: {
    ...data, coverage: { taskId: ticketId, head: 'd'.repeat(40), status: 'missing' },
    jobs: data.jobs.filter(j => j.revision),
  } } }
}
