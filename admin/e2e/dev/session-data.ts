const NOW = Date.parse('2026-11-05T12:00:00.000Z')
export const minutesAgo = (minutes: number): string => new Date(NOW - minutes * 60_000).toISOString()

export const STUDIO = '11111111-0000-4000-8000-000000000001'
export const MAXIS = '11111111-0000-4000-8000-000000000002'
export const THINKPAD = '11111111-0000-4000-8000-000000000003'
export const ORG = '22222222-0000-4000-8000-000000000001'

export const ALL = [
  { agent: 'claude', executorId: STUDIO, executorLabel: 'Studio Mac', root: 'nessie', sessionId: 'cccc0001-0000-4000-8000-000000000001',
    shared: false, status: 'waiting_for_input', title: 'Rename the board column menu', totalCostUsd: 1.42,
    turn: 6, updatedAt: minutesAgo(1) },
  { agent: 'codex', executorId: MAXIS, executorLabel: 'Maxis', root: 'nessie', sessionId: 'cccc0002-0000-4000-8000-000000000002',
    shared: true, status: 'working', title: 'Windows installer signing run', totalCostUsd: 0.18,
    turn: 2, updatedAt: minutesAgo(3) },
  { agent: 'claude', executorId: STUDIO, executorLabel: 'Studio Mac', root: 'salesnerd', sessionId: 'cccc0003-0000-4000-8000-000000000003',
    shared: false, status: 'starting', title: 'Tender ingest retry budget', totalCostUsd: 0, turn: 0,
    updatedAt: minutesAgo(4) },
  { agent: 'terminal', executorId: MAXIS, executorLabel: 'Maxis', root: 'nessie', sessionId: 'cccc0004-0000-4000-8000-000000000004',
    shared: true, status: 'unknown', title: 'pnpm dev', totalCostUsd: 0, turn: 0, updatedAt: minutesAgo(140) },
  { agent: 'codex', executorId: STUDIO, executorLabel: 'Studio Mac', root: 'nessie', sessionId: 'cccc0005-0000-4000-8000-000000000005',
    origin: 'external' as const, shared: false, status: 'unknown', title: 'Look at the flaky presence test',
    totalCostUsd: 0, turn: 0, updatedAt: minutesAgo(60 * 26) },
  { agent: 'claude', executorId: MAXIS, executorLabel: 'Maxis', root: 'nessie', sessionId: 'cccc0006-0000-4000-8000-000000000006',
    shared: true, status: 'failed', reason: 'host_lost', title: 'Upgrade the Prisma client',
    totalCostUsd: 3.05, turn: 11, updatedAt: minutesAgo(60 * 5) },
  { agent: 'claude', executorId: STUDIO, executorLabel: 'Studio Mac', root: 'nessie', sessionId: 'cccc0007-0000-4000-8000-000000000007',
    shared: false, status: 'closed', title: 'Email signature merge fields', totalCostUsd: 0.91, turn: 4,
    updatedAt: minutesAgo(60 * 9) },
]

/**
 * The computers the column lists: two answering, one not. How hard each is
 * working is the executor's to report and does not travel yet, so the rows
 * say what they can — the work on them, or why they can take none.
 */
export const COMPUTERS = [
  { id: STUDIO, label: 'Studio Mac', status: 'online', scope: { kind: 'private', organizationId: ORG },
    profiles: ['coding_session'], authorizationRevision: 1, viewerAccess: { kind: 'owner' },
    createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z', },
  { id: MAXIS, label: 'Maxis', status: 'online', scope: { kind: 'organization', organizationId: ORG },
    profiles: ['coding_session'], authorizationRevision: 1, sharedWithTeam: true,
    viewerAccess: { kind: 'team' },
    createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z', },
  { id: THINKPAD, label: 'Ondrej’s ThinkPad', status: 'offline', viewerAccess: { kind: 'owner' },
    scope: { kind: 'private', organizationId: ORG }, profiles: ['coding_session'], authorizationRevision: 1,
    createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z' },
]

const BOARD_SESSION_SCREEN = [
  '\u001b[1mStudio Mac\u001b[0m — nessie',
  '',
  '> Rename the board column menu',
  '',
  '  Read  admin/src/components/features/boards/BoardColumnMenu.tsx',
  '  Edit  admin/src/components/features/boards/BoardColumnMenu.tsx',
  '  Bash  pnpm --filter @nessie/admin lint',
  '',
  'The menu now says “Rename column”. Shall I run the focused gate as well?',
  '',
].join('\r\n')

/** Distinct previews make a stale conversation visible when switching sessions. */
type TranscriptRow = Pick<(typeof ALL)[number], 'executorLabel' | 'root' | 'sessionId' | 'title'>

export const sessionTranscript = (row: TranscriptRow) => {
  if (row.sessionId === ALL[0]!.sessionId) {
    return {
      screen: BOARD_SESSION_SCREEN,
      messages: [
        { id: 'm1', role: 'user', at: null, parts: [{ kind: 'text', text: 'Rename the board column menu.' }] },
        { id: 'm2', role: 'assistant', at: null, parts: [
          { kind: 'text', text: 'I changed the menu label to **Rename column**. The focused checks pass.' },
          { kind: 'tool_call', name: 'Edit', text: 'BoardColumnMenu.tsx' },
        ] },
      ],
    }
  }
  const request = `Session task: ${row.title}`
  return {
    screen: `${row.executorLabel} — ${row.root}\r\n\r\n> ${row.title}\r\n`,
    messages: [{ id: `${row.sessionId}-request`, role: 'user', at: null, parts: [{ kind: 'text', text: request }] }],
  }
}
