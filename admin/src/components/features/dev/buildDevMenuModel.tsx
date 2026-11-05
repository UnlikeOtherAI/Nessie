import type { TFunction } from 'i18next'
import type { ExecutorCodingAgentName } from '@nessie/schemas'

import type { IconName } from '../../primitives/icons'
import type {
  SidebarMenuCount, SidebarMenuGroup, SidebarMenuItem, SidebarMenuModel,
} from '../../shared/sidebar-menu'
import { EXECUTOR_CODING_AGENT_LABELS } from '../executors/executor-presentation'
import { devTaskPath, type DevComputer, type DevStage, type DevTask } from '../../../lib/dev-work'

/**
 * The Dev column: every piece of coding work this reader may watch, in the
 * four groups a person sorts it into. What it holds is this function's; how a
 * row is drawn is the one sidebar menu's, as it is for Channels and Projects.
 *
 * The live groups are always open — a person opens Dev to see what is
 * happening now. Idle and Finished are shelves folded under them, each saying
 * how much is behind it, which is what keeps a hundred saved Codex
 * conversations from burying the two tasks that are running.
 */

export const DEV_COMPUTERS_FOLD = 'dev-computers'
export const DEV_SESSIONS_FOLD = 'dev-sessions'
export const DEV_IDLE_FOLD = 'dev-idle'
export const DEV_FINISHED_FOLD = 'dev-finished'
/**
 * Everything the reader folds. Computers and Sessions are the section's two
 * halves and both start open; the Idle and Finished shelves inside Sessions
 * start closed, which is what keeps a hundred saved conversations from
 * burying the two tasks that are running.
 */
export const DEV_FOLDS = [DEV_COMPUTERS_FOLD, DEV_SESSIONS_FOLD, DEV_IDLE_FOLD, DEV_FINISHED_FOLD] as const
export const DEV_FOLDS_CLOSED_AT_FIRST: readonly string[] = [DEV_IDLE_FOLD, DEV_FINISHED_FOLD]

const AGENT_ICONS: Record<ExecutorCodingAgentName, IconName> = {
  claude: 'sparkles',
  codex: 'code',
  terminal: 'tools',
}

export type DevMenuInput = {
  /** The computers this reader can reach, busiest first. */
  computers: readonly DevComputer[]
  /** Where a computer's own page lives, so Dev leads to it rather than copying it. */
  computerPath: (computerId: string) => string
  /** The reader has computers but none has answered with its own load yet. */
  computersState: { status: 'ready' } | { status: 'loading'; label: string }
  /** The task on screen, so its row reads as the current one. */
  currentTaskId: string | null
  /** Older work the newest page did not reach. */
  hasMore: boolean
  /** How long ago the computer last reported, short and in the reader's language. */
  since: (updatedAt: string) => string
  state: { status: 'ready' } | { status: 'loading'; label: string }
    | { status: 'error'; message: string; onRetry: () => void; retryLabel: string }
  t: TFunction<'dev'>
  tasks: Record<DevStage, DevTask[]>
}

/**
 * Two lines, as the work itself reads: what it is, and where and when it is
 * happening. The computer is not decoration — the same task means something
 * different on a person's laptop and on the build box — and at a sidebar's
 * width it cannot share one line with a title without eating it, which is why
 * this row draws its own name through `labelNode` rather than taking the
 * one-line default.
 */
const taskRow = (task: DevTask, input: DevMenuInput): SidebarMenuItem => ({
  ariaLabel: input.t('row.label', {
    computer: task.computer,
    program: EXECUTOR_CODING_AGENT_LABELS[task.agent],
    title: task.title,
  }),
  id: task.id,
  kind: 'row',
  label: task.title,
  labelNode: (
    <span className="flex min-w-0 flex-1 flex-col justify-center gap-[1px] py-1">
      <span className="truncate text-[color:var(--tx)]">{task.title}</span>
      <span className="truncate text-xs font-normal text-[color:var(--tx3)]">
        {`${task.computer} · ${task.root} · ${input.since(task.updatedAt)}`}
      </span>
    </span>
  ),
  leading: { icon: AGENT_ICONS[task.agent] },
  prewarm: devTaskPath(task.computerId, task.id),
  selection: input.currentTaskId === task.id ? 'current' : undefined,
  testId: `dev-task-${task.id}`,
  title: input.t('row.title', { folder: task.root, program: EXECUTOR_CODING_AGENT_LABELS[task.agent] }),
  to: devTaskPath(task.computerId, task.id),
})

const countOf = (rows: readonly DevTask[], input: DevMenuInput, stage: DevStage): SidebarMenuCount => ({
  label: input.t('stage.count', { count: rows.length, stage: input.t(`stage.${stage}`) }),
  text: String(rows.length),
})

/** A shelf: folded until asked for, and saying how much is behind it. */
const shelf = (stage: 'idle' | 'finished', input: DevMenuInput): SidebarMenuItem[] => {
  const rows = input.tasks[stage]
  if (!rows.length) return []
  return [{
    children: { items: rows.map((task) => taskRow(task, input)), status: 'ready' },
    count: countOf(rows, input, stage),
    id: stage === 'idle' ? DEV_IDLE_FOLD : DEV_FINISHED_FOLD,
    kind: 'fold',
    label: input.t(`stage.${stage}`),
    startsOpen: false,
    testId: `dev-shelf-${stage}`,
  }]
}

/** The live half of the column: what needs the reader, then what is running. */
const liveItems = (input: DevMenuInput): SidebarMenuItem[] => {
  const items: SidebarMenuItem[] = []
  for (const stage of ['attention', 'running'] as const) {
    const rows = input.tasks[stage]
    if (!rows.length) continue
    items.push({ id: `dev-heading-${stage}`, kind: 'heading', label: input.t(`stage.${stage}`) })
    items.push(...rows.map((task) => taskRow(task, input)))
  }
  if (!items.length) {
    const parked = input.tasks.idle.length + input.tasks.finished.length
    items.push({
      id: 'dev-nothing-live',
      kind: 'note',
      text: input.t(parked ? 'empty.nothingLive' : 'empty.nothing'),
      tone: 'quiet',
    })
  }
  return [...items, ...shelf('idle', input), ...shelf('finished', input)]
}

/**
 * One computer, with what it is doing with itself on its second line. A
 * machine that is not answering says so there instead, because a load from
 * before it went quiet is a number a person would act on.
 */
const computerRow = (computer: DevComputer, input: DevMenuInput): SidebarMenuItem => {
  const percent = (load: number): string => `${Math.round(load * 100)}%`
  const online = computer.status === 'online' || computer.status === 'draining'
  const readings = online ? [
    computer.load.cpu === undefined ? null : input.t('load.cpu', { value: percent(computer.load.cpu) }),
    computer.load.memory === undefined ? null : input.t('load.memory', { value: percent(computer.load.memory) }),
    computer.load.gpu === undefined ? null : input.t('load.gpu', { value: percent(computer.load.gpu) }),
  ].filter((reading): reading is string => reading !== null) : []
  const line = !online
    ? input.t(`presence.${computer.status}`)
    : readings.length ? readings.join(' · ') : input.t('load.unknown')
  return {
    ariaLabel: input.t('computer.label', { name: computer.name, readings: line }),
    ...(computer.running ? {
      count: { label: input.t('computer.running', { count: computer.running }), text: String(computer.running) },
    } : {}),
    id: `dev-computer-${computer.id}`,
    kind: 'row',
    label: computer.name,
    labelNode: (
      <span className="flex min-w-0 flex-1 flex-col justify-center gap-[1px] py-1">
        <span className="truncate text-[color:var(--tx)]">{computer.name}</span>
        <span className="truncate text-xs font-normal text-[color:var(--tx3)]">{line}</span>
      </span>
    ),
    leading: { icon: 'computer' },
    prewarm: input.computerPath(computer.id),
    testId: `dev-computer-${computer.id}`,
    to: input.computerPath(computer.id),
  }
}

const computerItems = (input: DevMenuInput): SidebarMenuItem[] => {
  if (input.computersState.status === 'loading') return []
  if (!input.computers.length) {
    return [{ id: 'dev-no-computers', kind: 'note', text: input.t('computer.none'), tone: 'quiet' }]
  }
  return input.computers.map((computer) => computerRow(computer, input))
}

export const buildDevMenuModel = (input: DevMenuInput): SidebarMenuModel => {
  const sessions: SidebarMenuItem = {
    children: input.state.status === 'ready'
      ? { items: liveItems(input), status: 'ready' }
      : input.state.status === 'loading'
        ? { label: input.state.label, status: 'loading' }
        : {
          message: input.state.message,
          onRetry: input.state.onRetry,
          retryLabel: input.state.retryLabel,
          status: 'error',
        },
    id: DEV_SESSIONS_FOLD,
    kind: 'fold',
    label: input.t('sections.sessions'),
    startsOpen: true,
    testId: 'dev-sessions',
  }
  const computers: SidebarMenuItem = {
    children: input.computersState.status === 'loading'
      ? { label: input.computersState.label, status: 'loading' }
      : { items: computerItems(input), status: 'ready' },
    id: DEV_COMPUTERS_FOLD,
    kind: 'fold',
    label: input.t('sections.computers'),
    startsOpen: true,
    testId: 'dev-computers',
  }
  const work: SidebarMenuGroup = {
    header: { collapsible: false, label: input.t('title') },
    id: 'dev-work',
    items: { items: [computers, sessions], status: 'ready' },
  }
  // Said rather than hidden: the column holds the newest page, and a reader
  // who cannot find an older task should know where the rest of it lives.
  const older: SidebarMenuGroup[] = input.hasMore && input.state.status === 'ready' ? [{
    id: 'dev-older',
    items: { items: [{ id: 'dev-older-note', kind: 'note', text: input.t('empty.older'), tone: 'quiet' }],
      status: 'ready' },
    separated: true,
  }] : []
  return {
    frame: 'aside',
    groups: [work, ...older],
    id: 'dev',
    label: input.t('title'),
    scrollKey: 'dev',
  }
}
