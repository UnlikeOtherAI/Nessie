import type { PendingStreamMessage, ThinkingEntry } from '../../src/facades/threads/thinking'
import type { AgentRecord, ChannelRecord, UserRecord } from '../../src/lib/api-client'

// The rooms, people and runs the steering fixture draws. `run.mjs` holds the
// same ids, because it plays the API these components read.

export const id = (tail: string) => `70000000-0000-4000-8000-${tail.padStart(12, '0')}`

export const ME = id('22')
export const ANNA = id('23')
export const AGENT_ID = id('3')
export const RUN_MAIN = id('1')
export const RUN_THREAD = id('6')
export const RUN_SHARED = id('7')
export const DM_THREAD = id('2')
export const SHARED_THREAD = id('12')
export const EARLY_ASK = id('101')
export const DM_ASK = id('103')
export const SHARED_ASK = id('112')

const T0 = '2026-10-12T09:00:00.000Z'

const user = (userId: string, displayName: string, channelIds: string[]): UserRecord => ({
  channelIds, createdAt: T0, displayName, email: `${displayName.split(' ')[0]?.toLowerCase()}@example.test`,
  id: userId, role: 'member', updatedAt: T0,
})

const room = (channelId: string, threadId: string, label: string, type: 'dm' | 'standard') => ({
  createdAt: T0, defaultThreadId: threadId, id: channelId, isGroupDm: false, label,
  personalAssistantPresences: [], projectId: id('30'), type, viewerCanPost: true, viewerIsMember: true,
  visibility: type === 'dm' ? 'private' : 'public',
}) as unknown as ChannelRecord

export const maxis = {
  channelIds: [id('4'), id('5')], id: AGENT_ID, name: 'Maxis', role: 'Bookkeeper', status: 'idle',
  systemManaged: false, visibility: 'team',
} as unknown as AgentRecord

const reasoning = (chunk: string, content: string): ThinkingEntry => ({ content, id: chunk, kind: 'reasoning' })
const tool = (chunk: string, content: string): ThinkingEntry => ({ content, id: chunk, kind: 'tool' })

export const RECEIPT_THINKING: ThinkingEntry[] = [
  reasoning('1', 'Listing the receipts folder for September before adding anything up.'),
  tool('2', 'executor_terminal_run: ls ~/Receipts/2026-09'),
  reasoning('3', 'Forty-one receipts. Grouping them by supplier from the file names first.'),
  tool('4', 'executor_terminal_run: grep -h "Total" ~/Receipts/2026-09/*.txt'),
]

export type FixtureCase = {
  channel: ChannelRecord
  pending: PendingStreamMessage[]
  threadId: string
  users: UserRecord[]
}

const live = (runId: string, rootMessageId: string | null, thinking = RECEIPT_THINKING): PendingStreamMessage => ({
  agentId: AGENT_ID, content: '', rootMessageId, runId, steeringRequesterUserId: ME, thinking,
})

export const CASES: Record<string, FixtureCase> = {
  // A one-on-one room: Maxis works in the main chat for the one person in it.
  dm: {
    channel: room(id('4'), DM_THREAD, 'Maxis', 'dm'),
    pending: [{ ...live(RUN_MAIN, null), content: 'I found 41 receipts. I’m checking two possible duplicates.',
      replyStartedAt: '2026-10-12T08:54:00.000Z' }],
    threadId: DM_THREAD,
    users: [user(ME, 'Ondřej Rafaj', [id('4')])],
  },
  // The same room, with Maxis answering under an earlier message.
  'dm-thread': {
    channel: room(id('4'), DM_THREAD, 'Maxis', 'dm'),
    pending: [live(RUN_THREAD, EARLY_ASK)],
    threadId: DM_THREAD,
    users: [user(ME, 'Ondřej Rafaj', [id('4')])],
  },
  // Nothing is working: each finished run's record is opened again from what
  // it posted — its reply, or the notice it left when it was paused.
  'dm-ended': {
    channel: room(id('4'), DM_THREAD, 'Maxis', 'dm'),
    pending: [],
    threadId: DM_THREAD,
    users: [user(ME, 'Ondřej Rafaj', [id('4')])],
  },
  // A shared room: Maxis answers the viewer in the thread under their message.
  shared: {
    channel: room(id('5'), SHARED_THREAD, 'sales', 'standard'),
    pending: [live(RUN_SHARED, SHARED_ASK, RECEIPT_THINKING.slice(0, 2))],
    threadId: SHARED_THREAD,
    users: [user(ME, 'Ondřej Rafaj', [id('5')]), user(ANNA, 'Anna Novák', [id('5')])],
  },
}
