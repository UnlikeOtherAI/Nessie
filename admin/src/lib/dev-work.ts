import type {
  ExecutorCodingAgentName, ExecutorCodingSessionStatus, ExecutorHostSessionListSchema,
  ExecutorMachineStats, ExecutorRecordResponse,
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
  /** The coding assistant or program running it, in its everyday name. */
  agent: ExecutorCodingAgentName
  /** The computer it runs on, as its owner named it. */
  computer: string
  computerId: string
  /** Found already open on the computer rather than started from Nessie. */
  existing: boolean
  id: string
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
}

/**
 * The four states a person sorts this work into, which are the list column's
 * groups. They are a reading of the seven wire statuses, not a second set:
 * `unknown` is a saved conversation whose live state the computer cannot see,
 * so it is `idle` and never `running` — counting it as running once filled a
 * computer's list with days-old Codex history.
 */
export type DevStage = 'attention' | 'running' | 'idle' | 'finished'

export const DEV_STAGES: readonly DevStage[] = ['attention', 'running', 'idle', 'finished']

const STAGES: Record<ExecutorCodingSessionStatus, DevStage> = {
  closed: 'finished',
  failed: 'finished',
  interrupted: 'finished',
  starting: 'running',
  unknown: 'idle',
  waiting_for_input: 'attention',
  working: 'running',
}

type HostSession = z.infer<typeof ExecutorHostSessionListSchema>[number]

export const toDevTask = (session: HostSession): DevTask => ({
  agent: session.agent,
  computer: session.executorLabel,
  computerId: session.executorId,
  existing: session.origin === 'external',
  id: session.sessionId,
  root: session.root,
  shared: session.shared,
  stage: STAGES[session.status],
  status: session.status,
  title: session.title,
  totalCostUsd: session.totalCostUsd ?? null,
  turn: session.turn ?? null,
  updatedAt: session.updatedAt,
})

/** The address Dev watches one task at. */
export const devTaskPath = (computerId: string, taskId: string): string =>
  `/dev/${encodeURIComponent(computerId)}/${encodeURIComponent(taskId)}`

/** Newest report first inside each group, which is the order work came back in. */
const byNewest = (left: DevTask, right: DevTask): number => right.updatedAt.localeCompare(left.updatedAt)

export const groupDevTasks = (tasks: readonly DevTask[]): Record<DevStage, DevTask[]> => {
  const groups: Record<DevStage, DevTask[]> = { attention: [], running: [], idle: [], finished: [] }
  for (const task of tasks) groups[task.stage].push(task)
  for (const stage of DEV_STAGES) groups[stage].sort(byNewest)
  return groups
}

/** How many pieces of work are live now: what the rail's badge and the empty state count. */
export const devLiveCount = (tasks: readonly DevTask[]): number =>
  tasks.filter((task) => task.stage === 'attention' || task.stage === 'running').length

/* -------------------------------------------------------------------------- */
/* The computers the work runs on                                             */
/* -------------------------------------------------------------------------- */

/**
 * One computer as Dev lists it: what it is called, whether it is answering,
 * and how hard it is working. The load is the computer's own — the one fact
 * that answers "can I send work there now" — and it names nothing running on
 * it, which is what lets a teammate see it on a machine that is not theirs.
 */
export type DevComputer = {
  id: string
  /** Fractions of capacity, 0 to 1; absent where the machine did not say. */
  load: { cpu?: number; gpu?: number; memory?: number }
  name: string
  /** How many pieces of live work Dev is listing on it. */
  running: number
  /** The clock on the reading, so a stale figure can be read as stale. */
  statsObservedAt: string | null
  status: ExecutorRecordResponse['status']
}

/**
 * The busiest card, not an average of them: a rig with one card pinned and
 * three idle is busy, and the mean would say it is a quarter busy.
 */
const gpuLoadOf = (stats: ExecutorMachineStats | undefined): number | undefined => {
  const loads = (stats?.gpus ?? []).map((gpu) => gpu.load).filter((load): load is number => load !== undefined)
  return loads.length ? Math.max(...loads) : undefined
}

const memoryLoadOf = (stats: ExecutorMachineStats | undefined): number | undefined => {
  const memory = stats?.memory
  return memory && memory.totalBytes > 0 ? memory.usedBytes / memory.totalBytes : undefined
}

export const toDevComputer = (
  executor: ExecutorRecordResponse, tasks: readonly DevTask[],
): DevComputer => {
  const stats = executor.machineStats?.stats
  return {
    id: executor.id,
    load: {
      ...(stats?.cpu ? { cpu: stats.cpu.load } : {}),
      ...(gpuLoadOf(stats) === undefined ? {} : { gpu: gpuLoadOf(stats) }),
      ...(memoryLoadOf(stats) === undefined ? {} : { memory: memoryLoadOf(stats) }),
    },
    name: executor.label,
    running: tasks.filter((task) => (
      task.computerId === executor.id && (task.stage === 'running' || task.stage === 'attention')
    )).length,
    statsObservedAt: executor.machineStats?.observedAt ?? null,
    status: executor.status,
  }
}

/**
 * The computers worth listing in Dev: the ones that can do coding work, with
 * the ones doing some now at the top and the rest in their own names' order.
 * A machine that has never finished pairing is not one a person can send work
 * to, so it is not here; Computers is where that is dealt with.
 */
export const devComputers = (
  executors: readonly ExecutorRecordResponse[], tasks: readonly DevTask[],
): DevComputer[] => executors
  .filter((executor) => executor.status !== 'pending_pairing' && executor.status !== 'revoked')
  .map((executor) => toDevComputer(executor, tasks))
  .sort((left, right) => right.running - left.running || left.name.localeCompare(right.name))
