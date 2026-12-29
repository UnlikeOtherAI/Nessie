import type {
  DevEnvironmentsResponse, DevHours, DevLogEntry, DevMachine, DevMachinesResponse, DevPlacementView,
  DevSessionLog, DevUseAvailability, DevUseNow, DevWorkDetail, DevWorkEvent, DevWorkItem, DevWorkList,
  DevWorkSession,
} from '@nessie/schemas'

const startedAt = '2026-12-07T08:30:00.000Z'
const outsideOffice: DevHours = {
  mode: 'outside',
  hours: {
    timeZone: 'Europe/Prague',
    days: {
      mon: { start: '08:00', end: '18:00' }, tue: { start: '08:00', end: '18:00' },
      wed: { start: '08:00', end: '18:00' }, thu: { start: '08:00', end: '18:00' },
      fri: { start: '08:00', end: '18:00' }, sat: null, sun: null,
    },
  },
}
const anyTime: DevUseAvailability = { enabled: true, hours: null }
const noBuilds: DevUseAvailability = { enabled: false, hours: null }
const available: DevUseNow = { available: true, reason: null, changesAt: null }
const buildsOff: DevUseNow = { available: false, reason: 'builds_off', changesAt: null }
const outsideNow: DevUseNow = { available: false, reason: 'outside_hours', changesAt: '2026-12-07T17:00:00.000Z' }

const studio = { id: '20000000-0000-4000-8000-000000000001', label: 'Studio Mac' }
const maxis = { id: '20000000-0000-4000-8000-000000000002', label: 'Maxis' }
const minis = { id: '20000000-0000-4000-8000-000000000003', label: 'Minis' }
const umac = { id: '20000000-0000-4000-8000-000000000004', label: 'umac' }
const liberator = { id: '20000000-0000-4000-8000-000000000005', label: 'Liberator' }
const anna = { id: '20000000-0000-4000-8000-000000000006', label: "Anna's MacBook" }
const webProject = { id: '30000000-0000-4000-8000-000000000001', name: 'Nessie Web' }
const apiProject = { id: '30000000-0000-4000-8000-000000000002', name: 'Nessie API' }
const webBoard = { id: '70000000-0000-4000-8000-000000000001', name: 'Product' }
const apiBoard = { id: '70000000-0000-4000-8000-000000000002', name: 'Platform' }
const cto = { id: '40000000-0000-4000-8000-000000000001', name: 'CTO' }
const reviewer = { id: '40000000-0000-4000-8000-000000000002', name: 'Reviewer' }

type SessionSeed = Pick<DevWorkSession, 'id' | 'role' | 'title' | 'state' | 'updatedAt'> & Partial<DevWorkSession>
const t3 = (seed: SessionSeed): DevWorkSession => ({
  source: 't3', waiting: null, machine: null, provider: 'codex', model: 'gpt-6.2-astra', parentId: null,
  startedAt, openUrl: `https://t3.example.test/threads/${seed.id}`, watchPath: null, ...seed,
})
const native = (seed: SessionSeed & Pick<DevWorkSession, 'watchPath'>): DevWorkSession => ({
  source: 'native', waiting: null, machine: null, provider: 'claude', model: 'claude-opus-5-5', parentId: null,
  startedAt, openUrl: null, ...seed,
})

const implementer = t3({
  id: 't3-nes-413-implement', role: 'implementer', title: 'Implement column menu labels', state: 'working',
  machine: maxis, updatedAt: '2026-12-07T09:56:00.000Z',
  lineage: { repository: 'example/web', branch: 'nessie/keyboard-menu', base: 'main', workId: '61000000-0000-4000-8000-000000000001',
    generation: 2, requestKey: '61000000-0000-4000-8000-000000000002', threadId: 'keyboard-thread',
    parentThreadId: null, head: null, active: true, configuredModel: 'gpt-6.2-astra', configuredEffort: 'high',
    observedModel: 'gpt-6.2-astra', observedEffort: null },
})
const helper = t3({
  id: 't3-nes-413-helper', role: 'helper', title: 'Check keyboard navigation', state: 'working', machine: maxis,
  parentId: implementer.id, provider: 'claude', model: 'claude-opus-5-5', updatedAt: '2026-12-07T09:54:00.000Z',
})
const approval = t3({
  id: 't3-nes-414-approval', role: 'implementer', title: 'Approve the schema migration', state: 'waiting',
  waiting: { kind: 'approval', answerableHere: false }, machine: maxis, provider: 'claude', model: 'claude-opus-5-5',
  updatedAt: '2026-12-07T09:58:00.000Z',
})
const question = t3({
  id: 't3-nes-415-question', role: 'implementer', title: 'Clarify the retry behaviour', state: 'waiting',
  waiting: { kind: 'question', answerableHere: false }, updatedAt: '2026-12-07T09:57:00.000Z',
})
const reviewSession = t3({
  id: 't3-nes-416-review', role: 'reviewer', title: 'Review the command palette', state: 'idle', machine: minis,
  provider: 'claude', model: 'claude-opus-5-5', updatedAt: '2026-12-07T09:48:00.000Z',
})
const mergeSession = t3({
  id: 't3-nes-417-merge', role: 'implementer', title: 'Verify queue retries', state: 'idle', machine: minis,
  updatedAt: '2026-12-07T09:46:00.000Z',
})
const pausedSession = t3({
  id: 't3-nes-418-paused', role: 'implementer', title: 'Pause notification grouping', state: 'paused',
  machine: liberator, provider: 'claude', model: 'claude-opus-5-5', updatedAt: '2026-12-07T09:05:00.000Z',
})
const failedSession = t3({
  id: 't3-nes-419-failed', role: 'implementer', title: 'Repair webhook ordering', state: 'failed', machine: umac,
  updatedAt: '2026-12-07T09:40:00.000Z',
})
const nativeSession = native({
  id: 'native-nes-420', role: 'implementer', title: 'Tidy the billing empty state', state: 'working', machine: minis,
  watchPath: `/admin/computers/${minis.id}/sessions/native-nes-420`, updatedAt: '2026-12-07T09:44:00.000Z',
})
const otherT3 = t3({
  id: 't3-personal-refactor', role: 'implementer', title: 'Explore a smaller date picker', state: 'working',
  machine: maxis, updatedAt: '2026-12-07T09:35:00.000Z',
})
const otherNative = native({
  id: 'native-personal-cli', role: 'implementer', title: 'Update local CLI completions', state: 'idle', machine: studio,
  watchPath: `/admin/computers/${studio.id}/sessions/native-personal-cli`, updatedAt: '2026-12-07T09:20:00.000Z',
})

type TicketSeed = Pick<DevWorkItem, 'taskId' | 'key' | 'title' | 'stage' | 'updatedAt'> & Partial<DevWorkItem>
const ticket = (seed: TicketSeed): DevWorkItem => ({
  project: webProject, board: webBoard, column: 'In progress', stageReason: null, agent: cto, sessions: [],
  pullRequest: null, startedAt, ...seed,
})
const waiting = ticket({
  taskId: '10000000-0000-4000-8000-000000000001', key: 'NES-412', title: 'Rename the board column menu',
  stage: 'waiting', stageReason: 'slots_full', column: 'Todo', updatedAt: '2026-12-07T09:10:00.000Z',
})
const working = ticket({
  taskId: '10000000-0000-4000-8000-000000000002', key: 'NES-413', title: 'Make board menus keyboard friendly',
  stage: 'working', sessions: [implementer, helper], updatedAt: '2026-12-07T09:56:00.000Z',
})
const needsApproval = ticket({
  taskId: '10000000-0000-4000-8000-000000000003', key: 'NES-414', title: 'Add a safe session cleanup migration',
  project: apiProject, board: apiBoard, stage: 'needs_you', stageReason: 'approval', sessions: [approval],
  updatedAt: '2026-12-07T09:58:00.000Z',
})
const needsQuestion = ticket({
  taskId: '10000000-0000-4000-8000-000000000004', key: 'NES-415', title: 'Retry disconnected thread delivery',
  project: apiProject, board: apiBoard, stage: 'needs_you', stageReason: 'question', sessions: [question],
  updatedAt: '2026-12-07T09:57:00.000Z',
})
const inReview = ticket({
  taskId: '10000000-0000-4000-8000-000000000005', key: 'NES-416', title: 'Remember the last command palette search',
  stage: 'review', stageReason: 'review_requested', agent: reviewer, sessions: [reviewSession],
  pullRequest: { url: 'https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/pulls/416', number: 416, state: 'open', checks: 'passing' },
  updatedAt: '2026-12-07T09:48:00.000Z',
})
const merging = ticket({
  taskId: '10000000-0000-4000-8000-000000000006', key: 'NES-417', title: 'Preserve queue retries after a restart',
  project: apiProject, board: apiBoard, stage: 'merge_checks', sessions: [mergeSession],
  pullRequest: { url: 'https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/pulls/417', number: 417, state: 'open', checks: 'pending' },
  updatedAt: '2026-12-07T09:46:00.000Z',
})
const paused = ticket({
  taskId: '10000000-0000-4000-8000-000000000007', key: 'NES-418', title: 'Group repeated notification updates',
  stage: 'paused', stageReason: 'work_paused', sessions: [pausedSession], updatedAt: '2026-12-07T09:05:00.000Z',
})
const blocked = ticket({
  taskId: '10000000-0000-4000-8000-000000000008', key: 'NES-419', title: 'Keep webhook deliveries in order',
  project: apiProject, board: apiBoard, stage: 'blocked', stageReason: 'session_failed', sessions: [failedSession],
  updatedAt: '2026-12-07T09:40:00.000Z',
})
const nativeWorking = ticket({
  taskId: '10000000-0000-4000-8000-000000000009', key: 'NES-420', title: 'Tidy the billing empty state',
  stage: 'working', sessions: [nativeSession], updatedAt: '2026-12-07T09:44:00.000Z',
})

export const devOpenWork: DevWorkList = {
  items: [needsApproval, needsQuestion, working, nativeWorking, inReview, merging, blocked, paused, waiting],
  other: [otherT3, otherNative], nextCursor: null,
}
const doneOne = ticket({
  taskId: '10000000-0000-4000-8000-00000000000a', key: 'NES-408', title: 'Open ticket links in a new tab',
  startedAt: '2026-12-06T14:00:00.000Z',
  stage: 'done', column: 'Done', pullRequest: {
    url: 'https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/pulls/408', number: 408, state: 'merged', checks: 'passing',
  }, sessions: [t3({ id: 't3-nes-408', role: 'implementer', title: 'Finish ticket links', state: 'closed',
    startedAt: '2026-12-06T14:05:00.000Z', updatedAt: '2026-12-06T16:20:00.000Z' })], updatedAt: '2026-12-06T16:20:00.000Z',
})
const doneTwo = ticket({
  taskId: '10000000-0000-4000-8000-00000000000b', key: 'NES-401', title: 'Return stable health check timestamps',
  startedAt: '2026-12-05T12:00:00.000Z',
  project: apiProject, board: apiBoard, stage: 'done', column: 'Done', pullRequest: {
    url: 'https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/pulls/401', number: 401, state: 'merged', checks: 'passing',
  }, sessions: [t3({ id: 't3-nes-401', role: 'implementer', title: 'Finish health timestamps', state: 'closed',
    provider: 'claude', model: 'claude-opus-5-5', startedAt: '2026-12-05T12:05:00.000Z', updatedAt: '2026-12-05T14:10:00.000Z' })],
  updatedAt: '2026-12-05T14:10:00.000Z',
})
export const devDoneWork: DevWorkList = { items: [doneOne, doneTwo], other: [], nextCursor: null }
export const devEmptyWork: DevWorkList = { items: [], other: [], nextCursor: null }
const tickets = [...devOpenWork.items, ...devDoneWork.items]

const machine = (
  id: string, label: string, os: DevMachine['os'], settings: DevMachine['settings'],
  now: DevMachine['now'], running: number, limit: number, load: DevMachine['load'], work: DevMachine['work'],
  extra: Partial<DevMachine> = {},
): DevMachine => ({
  id, label, os, status: 'online', viewer: { owns: false, canManage: true }, settings, pause: null,
  sessions: { running, limit }, now, load, work, ...extra,
})
const ticketWork = (item: DevWorkItem, session: DevWorkSession) => ({
  sessionId: session.id, source: session.source, title: session.title,
  ticket: { taskId: item.taskId, key: item.key, title: item.title },
})
export const devMachines: DevMachinesResponse = { machines: [
  machine(studio.id, studio.label, 'macos', {
    kind: 'personal', sessions: { enabled: true, hours: outsideOffice }, builds: noBuilds, maxSessions: 2, lendToTeam: false,
  }, { sessions: outsideNow, builds: buildsOff }, 1, 2, {
    cpu: 24, memoryUsedBytes: 12_000_000_000, memoryTotalBytes: 32_000_000_000, cores: 12,
    capturedAt: '2026-12-07T09:59:00.000Z',
  }, [{ sessionId: otherNative.id, source: 'native', title: otherNative.title, ticket: null }], {
    viewer: { owns: true, canManage: true },
  }),
  machine(maxis.id, maxis.label, 'windows', { kind: 'team', sessions: anyTime, builds: anyTime, maxSessions: 6, lendToTeam: true },
    { sessions: available, builds: available }, 4, 6, {
      cpu: 61, memoryUsedBytes: 48_000_000_000, memoryTotalBytes: 64_000_000_000, cores: 24,
      capturedAt: '2026-12-07T09:59:00.000Z',
    }, [ticketWork(working, implementer), ticketWork(working, helper), ticketWork(needsApproval, approval),
      { sessionId: otherT3.id, source: 't3', title: otherT3.title, ticket: null }]),
  machine(minis.id, minis.label, 'windows', { kind: 'team', sessions: anyTime, builds: anyTime, maxSessions: 3, lendToTeam: true },
    { sessions: { available: false, reason: 'slots_full', changesAt: null }, builds: available }, 3, 3, {
      cpu: 88, memoryUsedBytes: 28_000_000_000, memoryTotalBytes: 32_000_000_000, cores: 16,
      capturedAt: '2026-12-07T09:59:00.000Z',
    }, [ticketWork(inReview, reviewSession), ticketWork(merging, mergeSession),
      ticketWork(nativeWorking, nativeSession)]),
  machine(umac.id, umac.label, 'linux', { kind: 'team', sessions: anyTime, builds: anyTime, maxSessions: 4, lendToTeam: true },
    { sessions: { available: false, reason: 'offline', changesAt: null },
      builds: { available: false, reason: 'offline', changesAt: null } }, 0, 4, null, [], { status: 'offline' }),
  machine(liberator.id, liberator.label, 'macos', { kind: 'team', sessions: anyTime, builds: anyTime, maxSessions: 4, lendToTeam: true },
    { sessions: { available: false, reason: 'work_paused', changesAt: '2026-12-07T11:00:00.000Z' },
      builds: { available: false, reason: 'work_paused', changesAt: '2026-12-07T11:00:00.000Z' } }, 0, 4, {
      cpu: 3, memoryUsedBytes: 8_000_000_000, memoryTotalBytes: 16_000_000_000, cores: 8,
      capturedAt: '2026-12-07T09:59:00.000Z',
    }, [], { pause: { pausedAt: '2026-12-07T09:00:00.000Z', until: '2026-12-07T11:00:00.000Z',
      by: { kind: 'person', name: 'Marta' } } }),
  machine(anna.id, anna.label, 'macos', {
    kind: 'personal', sessions: { enabled: true, hours: outsideOffice }, builds: noBuilds, maxSessions: 2, lendToTeam: true,
  }, { sessions: outsideNow, builds: buildsOff }, 0, 2, {
    cpu: 12, memoryUsedBytes: 9_000_000_000, memoryTotalBytes: 16_000_000_000, cores: 8,
    capturedAt: '2026-12-07T09:58:00.000Z',
  }, [], { viewer: { owns: false, canManage: false } }),
] }

const event = (id: string, at: string, kind: string, sessionId: string | null, detail: string | null): DevWorkEvent =>
  ({ id, at, kind, sessionId, detail })
const histories: Record<string, Pick<DevWorkDetail, 'threadPath' | 'events' | 'usage'>> = {
  [working.taskId]: {
    threadPath: '/channels/engineering/threads/keyboard-menu', events: [
      event('413-6', '2026-12-07T09:56:00.000Z', 'session_progress', implementer.id, 'Keyboard tests are passing.'),
      event('413-5', '2026-12-07T09:54:00.000Z', 'session_progress', helper.id, 'Checking focus return.'),
      event('413-4', '2026-12-07T09:32:00.000Z', 'session_started', helper.id, 'Started an accessibility review.'),
      event('413-3', '2026-12-07T09:12:00.000Z', 'session_progress', implementer.id, 'Updated the menu model.'),
      event('413-2', '2026-12-07T08:45:00.000Z', 'session_started', implementer.id, 'Implementation started.'),
      event('413-1', startedAt, 'started', null, 'CTO picked up the ticket.'),
    ], usage: { missingRuns: 4, agentRows: [
      { billing: 'billed', provider: 'anthropic', model: 'claude-sonnet-4-5', calls: 5,
        inputTokens: 420_000, cacheReadTokens: 310_000, cacheWriteTokens: 40_000, outputTokens: 8_400 },
      { billing: 'local', provider: 'openai-compatible', model: 'cli:codex', calls: 12,
        inputTokens: 980_000, cacheReadTokens: null, cacheWriteTokens: null, outputTokens: 11_200 },
    ], rows: [
      { role: 'implementer', provider: 'codex', models: ['gpt-6.2-astra'], effort: 'high', runs: 6, failedRuns: 1,
        restarts: 2, incompleteRuns: 0, inputTokens: 18_432_120, cacheReadTokens: 16_904_448, cacheWriteTokens: null,
        outputTokens: 96_310, subagentInputTokens: null, subagentOutputTokens: null },
      { role: 'reviewer', provider: 'claudeAgent', models: ['claude-opus-5-5'], effort: 'medium', runs: 2,
        failedRuns: 0, restarts: 0, incompleteRuns: 1, inputTokens: 2_140_900, cacheReadTokens: 1_880_200,
        cacheWriteTokens: 201_000, outputTokens: 18_240, subagentInputTokens: null, subagentOutputTokens: null },
      { role: 'implementer', provider: null, models: ['grok-code'], effort: null, runs: 1, failedRuns: 0, restarts: 0,
        incompleteRuns: 1, inputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, outputTokens: null,
        subagentInputTokens: null, subagentOutputTokens: null },
    ] } },
  [needsApproval.taskId]: {
    threadPath: '/channels/platform/threads/cleanup-migration', usage: { rows: [], agentRows: [], missingRuns: 0 }, events: [
      event('414-6', '2026-12-07T09:58:00.000Z', 'approval_requested', approval.id, 'Approve the reviewed migration.'),
      event('414-5', '2026-12-07T09:43:00.000Z', 'session_progress', approval.id, 'Checked the rollback plan.'),
      event('414-4', '2026-12-07T09:25:00.000Z', 'session_progress', approval.id, 'Migration rehearsal passed.'),
      event('414-3', '2026-12-07T09:02:00.000Z', 'session_progress', approval.id, 'Added the cleanup query.'),
      event('414-2', '2026-12-07T08:44:00.000Z', 'session_started', approval.id, 'Implementation started.'),
      event('414-1', startedAt, 'started', null, 'CTO picked up the ticket.'),
    ] },
  [merging.taskId]: {
    threadPath: null, events: [
      event('417-7', '2026-12-07T09:46:00.000Z', 'checks_pending', mergeSession.id, 'Two checks are still running.'),
      event('417-6', '2026-12-07T09:38:00.000Z', 'pull_request_opened', mergeSession.id, 'Opened pull request #417.'),
      event('417-5', '2026-12-07T09:31:00.000Z', 'session_finished', mergeSession.id, 'Restart tests passed.'),
      event('417-4', '2026-12-07T09:16:00.000Z', 'session_progress', mergeSession.id, 'Added the retry regression test.'),
      event('417-3', '2026-12-07T08:58:00.000Z', 'session_progress', mergeSession.id, 'Reproduced the lost retry.'),
      event('417-2', '2026-12-07T08:42:00.000Z', 'session_started', mergeSession.id, 'Implementation started.'),
      event('417-1', startedAt, 'started', null, 'CTO picked up the ticket.'),
    ] },
}

// The Work table, sidebar and Done tab all open the same detail route.
export const devWorkDetails: Record<string, DevWorkDetail> = Object.fromEntries(tickets.map(item => [
  item.taskId, {
    ...item, ticketPath: `/projects/${item.project.id}/board?task=${item.taskId}`,
    ...(histories[item.taskId] ?? {
      threadPath: null,
      events: [
        ...(item.stage === 'done'
          ? [event(`${item.key}-merged`, item.updatedAt, 'pull_request_merged', null, null)] : []),
        ...item.sessions.flatMap(session => session.startedAt
          ? [event(session.id, session.startedAt, 'session_started', session.id, null)] : []),
      ],
    }),
  },
]))

const logEntry = (seed: Pick<DevLogEntry, 'id' | 'at' | 'kind' | 'text'> & Partial<DevLogEntry>): DevLogEntry =>
  ({ tool: null, truncated: false, ...seed })
export const devSessionLogs: Record<string, DevSessionLog> = {
  ...Object.fromEntries(tickets.flatMap(item => item.sessions.filter(session => session.source === 't3').map(session => [
    session.id, {
      session, olderCursor: null, newestCursor: null,
      entries: [logEntry({ id: `${session.id}-task`, at: session.startedAt, kind: 'user', text: item.title })],
    },
  ]))),
  [implementer.id]: { session: implementer, olderCursor: 'before:413:20', newestCursor: 'after:413:26', entries: [
    logEntry({ id: '413-log-1', at: '2026-12-07T09:30:00.000Z', kind: 'user', text: 'Finish the keyboard interactions.' }),
    logEntry({ id: '413-log-2', at: '2026-12-07T09:31:00.000Z', kind: 'assistant', text: 'I will check the focus flow first.' }),
    logEntry({ id: '413-log-3', at: '2026-12-07T09:32:00.000Z', kind: 'tool', text: 'Read the menu tests.',
      tool: { name: 'Read', status: 'succeeded', output: 'Found 18 keyboard cases.' } }),
    logEntry({ id: '413-log-4', at: '2026-12-07T09:35:00.000Z', kind: 'assistant', text: 'The earlier implementation notes are available.', truncated: true }),
    logEntry({ id: '413-log-5', at: '2026-12-07T09:40:00.000Z', kind: 'tool', text: 'Run focused menu checks.',
      tool: { name: 'pnpm test:boards-only', status: 'failed', output: 'FAIL: Escape did not restore focus.' } }),
    logEntry({ id: '413-log-6', at: '2026-12-07T09:55:00.000Z', kind: 'tool', text: 'Re-run the repaired checks.',
      tool: { name: 'pnpm test:boards-only', status: 'running', output: null } }),
    logEntry({ id: '413-log-7', at: null, kind: 'status', text: 'Working with one helper thread.' }),
  ] },
  [approval.id]: { session: approval, olderCursor: null, newestCursor: 'after:414:12', entries: [
    logEntry({ id: '414-log-1', at: '2026-12-07T09:20:00.000Z', kind: 'user', text: 'Rehearse the migration before applying it.' }),
    logEntry({ id: '414-log-2', at: '2026-12-07T09:21:00.000Z', kind: 'assistant', text: 'The rehearsal database is ready.' }),
    logEntry({ id: '414-log-3', at: '2026-12-07T09:25:00.000Z', kind: 'tool', text: 'Check the migration.',
      tool: { name: 'prisma migrate diff', status: 'succeeded', output: 'No unexpected schema changes.' } }),
    logEntry({ id: '414-log-4', at: '2026-12-07T09:58:00.000Z', kind: 'status', text: 'Waiting for migration approval.' }),
  ] },
}

const placementOption = (
  machineRef: { id: string, label: string }, kind: 'personal' | 'team', os: DevMachine['os'], running: number,
  limit: number, reason: DevPlacementView['options'][number]['reason'], changesAt: string | null = null,
): DevPlacementView['options'][number] => ({
  machineId: machineRef.id, label: machineRef.label, kind, os, eligible: reason === null, reason, changesAt,
  sessions: { running, limit },
})
export const devPlacementViews: Record<string, DevPlacementView> = {
  ...Object.fromEntries(tickets.map(item => [item.taskId, {
    canEdit: item.stage !== 'done', placement: { platform: null, pinnedMachineId: null },
    options: devMachines.machines.map(({ id, label, settings, os, sessions, now }) => ({
      machineId: id, label, kind: settings.kind, os, sessions,
      eligible: now.sessions.available, reason: now.sessions.reason, changesAt: now.sessions.changesAt,
    })),
  }])),
  [working.taskId]: { placement: { platform: null, pinnedMachineId: maxis.id }, canEdit: true, options: [
    placementOption(maxis, 'team', 'windows', 4, 6, null),
    placementOption(minis, 'team', 'windows', 3, 3, 'pinned_elsewhere'),
    placementOption(liberator, 'team', 'macos', 0, 4, 'pinned_elsewhere'),
    placementOption(umac, 'team', 'linux', 0, 4, 'pinned_elsewhere'),
    placementOption(studio, 'personal', 'macos', 1, 2, 'pinned_elsewhere'),
    placementOption(anna, 'personal', 'macos', 0, 2, 'pinned_elsewhere'),
  ] },
  [merging.taskId]: { placement: { platform: 'macos', pinnedMachineId: null }, canEdit: true, options: [
    placementOption(maxis, 'team', 'windows', 4, 6, 'platform_mismatch'),
    placementOption(minis, 'team', 'windows', 3, 3, 'slots_full'),
    placementOption(liberator, 'team', 'macos', 0, 4, 'work_paused', '2026-12-07T11:00:00.000Z'),
    placementOption(umac, 'team', 'linux', 0, 4, 'offline'),
    placementOption(studio, 'personal', 'macos', 1, 2, 'not_lent'),
    placementOption(anna, 'personal', 'macos', 0, 2, 'outside_hours', '2026-12-07T17:00:00.000Z'),
  ] },
}

export const devEnvironments: DevEnvironmentsResponse = {
  environments: [
    { id: '50000000-0000-4000-8000-000000000001', label: 'Studio T3 Code', machineId: studio.id, state: 'connected',
      viewerOwns: true, agents: [cto], projects: [
        { id: webProject.id, title: 'Nessie Web' }, { id: apiProject.id, title: 'Nessie API' },
      ] },
    { id: '50000000-0000-4000-8000-000000000002', label: 'Build room T3 Code', machineId: maxis.id, state: 'unreachable',
      viewerOwns: false, agents: [reviewer], projects: [{ id: apiProject.id, title: 'Nessie API' }] },
  ],
  unregistered: [{ instanceId: '60000000-0000-4000-8000-000000000001', label: 'Laptop T3 Code' }],
}
