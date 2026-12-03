import type {
  ExecutorCodingAgentName, ExecutorCodingSessionStatus, ExecutorHostSessionListSchema,
  ExecutorRecordResponse, ExecutorSessionPendingSummary, NativeSessionSource,
} from '@nessie/schemas'
import type { z } from 'zod'

/**
 * Dev's own reading of one piece of coding work, wherever it runs. The
 * section's list column and its watch screen are filled from this and nothing
 * else, so the two cannot describe the same work differently.
 *
 * It is built from the one cross-machine read (`GET /api/executor-sessions`),
 * which answers only the work this reader may watch — their own and what
 * somebody shared with them. There is no second entitlement decision here.
 */
export type DevTask = {
  /** The catalog supplies source independently of provider; legacy notices omit it. */
  source?: NativeSessionSource
  /** The coding assistant or program running it, in its everyday name. */
  agent: ExecutorCodingAgentName
  /** The computer it runs on, as its owner named it. */
  computer: string
  computerId: string
  /** Found already open on the computer rather than started from Nessie. */
  existing: boolean
  id: string
  /**
   * What it has stopped to ask its owner, without any of the content — an
   * approval, a question or a secret, and whether Nessie can answer it.
   * `null` when it is waiting on nobody, or its computer is too old to say.
   */
  pending: ExecutorSessionPendingSummary | null
  /** The named folder on that computer it was started in. */
  root: string
  /** Somebody else's work, shared with this reader. */
  shared: boolean
  stage: DevStage
  status: ExecutorCodingSessionStatus
  title: string
  /** What it has cost so far, when the computer has said; `null` when not. */
  totalCostUsd: number | null
  /** How many turns it has begun; `null` from a computer too old to say. */
  turn: number | null
  /** When the computer last reported on it. */
  updatedAt: string
  branch?: string | null
  pullRequest?: string | null
  workingSince?: string | null
}

/**
 * The list combines attention and running into Working, and idle and finished
 * into Settled. These stages are a reading of the seven wire statuses:
 * `unknown` is a saved conversation whose live state the computer cannot see,
 * so it is `idle` and never `running` — counting it as running once filled a
 * computer's list with days-old Codex history.
 */
export type DevStage = 'attention' | 'running' | 'idle' | 'finished'

const STAGES: Record<ExecutorCodingSessionStatus, DevStage> = {
  closed: 'finished',
  failed: 'finished',
  interrupted: 'finished',
  starting: 'running',
  unknown: 'idle',
  waiting_for_input: 'idle',
  working: 'running',
}

type HostSession = z.infer<typeof ExecutorHostSessionListSchema>[number]

/**
 * A session that has stopped to ask its owner something needs them, whatever
 * its wire status says: Codex waiting on an approval is still `working`, and a
 * session found open on the computer is `unknown` until it is answered there.
 */
export const devStageOf = (
  status: ExecutorCodingSessionStatus, pending: ExecutorSessionPendingSummary | null,
): DevStage => pending && STAGES[status] !== 'finished' ? 'attention' : STAGES[status]

export const toDevTask = (session: HostSession & Pick<DevTask, 'source' | 'branch' | 'pullRequest' | 'workingSince'>): DevTask => ({
  source: session.source,
  agent: session.agent,
  computer: session.executorLabel,
  computerId: session.executorId,
  existing: session.origin === 'external',
  id: session.sessionId,
  pending: session.pending ?? null,
  root: session.root,
  shared: session.shared,
  stage: devStageOf(session.status, session.pending ?? null),
  status: session.status,
  title: session.title,
  totalCostUsd: session.totalCostUsd ?? null,
  turn: session.turn ?? null,
  updatedAt: session.updatedAt,
  branch: session.branch,
  pullRequest: session.pullRequest,
  workingSince: session.workingSince,
})

/** The address Dev watches one task at. */
export const devTaskPath = (computerId: string, taskId: string): string =>
  `/dev/${encodeURIComponent(computerId)}/${encodeURIComponent(taskId)}`

/**
 * How soon a task needs this reader: an answer only they can give here, then
 * any other wait — another client's, or somebody else's session — then the
 * rest.
 */
const urgency = (task: DevTask): number => !task.pending ? 2 : task.pending.answerable && !task.shared ? 0 : 1

/**
 * Newest report first inside each group, which is the order work came back
 * in — except that work waiting on an answer comes first, longest-waiting
 * first.
 */
const byUrgency = (left: DevTask, right: DevTask): number => {
  if (left.stage !== right.stage) return left.stage === 'attention' ? -1 : 1
  const rank = urgency(left) - urgency(right)
  if (rank) return rank
  if (left.pending && right.pending) return left.pending.since.localeCompare(right.pending.since)
  return right.updatedAt.localeCompare(left.updatedAt)
}

const isWorking = (task: DevTask): boolean => task.stage === 'attention' || task.stage === 'running'

export const groupDevTasks = <Task extends DevTask>(tasks: readonly Task[]) => {
  const working: Task[] = []
  const settled: Task[] = []
  for (const task of tasks) (isWorking(task) ? working : settled).push(task)
  return { working: working.sort(byUrgency), settled: settled.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) }
}

/** How many pieces of work are live now: what the rail's badge and the empty state count. */
export const devLiveCount = (tasks: readonly DevTask[]): number =>
  tasks.filter(isWorking).length

/* -------------------------------------------------------------------------- */
/* The computers the work runs on                                             */
/* -------------------------------------------------------------------------- */

/**
 * One computer as Dev lists it: what it is called, whether it is answering,
 * and how much of this reader's work is on it.
 *
 * It says nothing yet about how hard the machine is working. That reading —
 * processor, memory, graphics — is the executor's to take and travels in
 * `@nessie/executor-protocol`, which now lives in the public executor
 * repository; the row is built to carry it the moment the protocol does.
 */
export type DevComputer = {
  id: string
  name: string
  /** How many pieces of live work Dev is listing on it. */
  running: number
  status: ExecutorRecordResponse['status']
}

export const toDevComputer = (
  executor: Pick<ExecutorRecordResponse, 'id' | 'label' | 'status'>, tasks: readonly DevTask[],
): DevComputer => ({
  id: executor.id,
  name: executor.label,
  running: tasks.filter((task) => task.computerId === executor.id && isWorking(task)).length,
  status: executor.status,
})

/**
 * The computers worth listing in Dev: the ones that can do coding work, with
 * the ones doing some now at the top and the rest in their own names' order.
 * A machine that has never finished pairing is not one a person can send work
 * to, so it is not here; Computers is where that is dealt with.
 */
export const devComputers = (
  executors: readonly Pick<ExecutorRecordResponse, 'id' | 'label' | 'status'>[], tasks: readonly DevTask[],
): DevComputer[] => executors
  .filter((executor) => executor.status !== 'pending_pairing' && executor.status !== 'revoked')
  .map((executor) => toDevComputer(executor, tasks))
  .sort((left, right) => right.running - left.running || left.name.localeCompare(right.name))
