import type { TFunction } from 'i18next'
import type { ExecutorCodingAgentName } from '@nessie/schemas'

import type { IconName } from '../../primitives/icons'
import {
  groupExpansionId,
  type SidebarMenuChildren, type SidebarMenuCount, type SidebarMenuGroup, type SidebarMenuItem,
  type SidebarMenuModel,
} from '../../shared/sidebar-menu'
import { EXECUTOR_CODING_AGENT_LABELS } from '../executors/executor-presentation'
import { devTaskPath, type DevComputer, type DevStage, type DevTask } from '../../../lib/dev-work'
import { ComputerStatusIcon } from './ComputerStatusIcon'

/**
 * Dev's column is four sections at one level, as Channels lists Projects,
 * Shared channels and Direct messages: the computers, then the sessions on
 * them by how alive they are. Active and Computers start open; Idle and
 * Finished start closed with their counts showing, which is what keeps a
 * hundred saved conversations from burying the two tasks that are running.
 */
export const DEV_COMPUTERS_GROUP = 'dev-computers'
export const DEV_ACTIVE_GROUP = 'dev-active'
export const DEV_IDLE_GROUP = 'dev-idle'
export const DEV_FINISHED_GROUP = 'dev-finished'
export const DEV_FOLDS = [
  DEV_COMPUTERS_GROUP, DEV_ACTIVE_GROUP, DEV_IDLE_GROUP, DEV_FINISHED_GROUP,
].map(groupExpansionId)
export const DEV_FOLDS_CLOSED_AT_FIRST: readonly string[] = [DEV_IDLE_GROUP, DEV_FINISHED_GROUP].map(groupExpansionId)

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
  currentComputerId: string | null
  dashboardCurrent?: boolean
  dashboardPath?: string
  ciCurrent?: boolean
  /** How long ago the computer last reported, short and in the reader's language. */
  since: (updatedAt: string) => string
  state: { status: 'ready' } | { status: 'loading'; label: string }
    | { status: 'error'; message: string; onRetry: () => void; retryLabel: string }
  more?: { busy: boolean; label: string; onPress: () => void }
  t: TFunction<'dev'>
  tasks: Record<DevStage, DevTask[]>
}

/**
 * What the session is waiting on its owner for, in a few words. It leads the
 * second line, because at a sidebar's width the end of the line is the part
 * that is cut. One Nessie cannot answer — a session open in its own client —
 * says where it can be.
 */
const pendingLine = (task: DevTask, input: DevMenuInput): string | null => {
  if (!task.pending) return null
  if (!task.pending.answerable) {
    return input.t('row.pendingElsewhere', { program: EXECUTOR_CODING_AGENT_LABELS[task.agent] })
  }
  return input.t(`row.pending.${task.pending.kind}`)
}

/**
 * Two lines, as the work itself reads: what it is, and where and when it is
 * happening. The computer is not decoration — the same task means something
 * different on a person's laptop and on the build box — and at a sidebar's
 * width it cannot share one line with a title without eating it, which is why
 * this row draws its own name through `labelNode` rather than taking the
 * one-line default.
 */
const taskRow = (task: DevTask, input: DevMenuInput): SidebarMenuItem => {
  const pending = pendingLine(task, input)
  const second = pending
    ? `${pending} · ${task.computer} · ${task.root}`
    : `${task.computer} · ${task.root} · ${task.stage === 'attention'
      ? input.t('row.waiting') : input.since(task.updatedAt)}`
  return {
    ariaLabel: input.t('row.label', {
      computer: task.computer,
      program: EXECUTOR_CODING_AGENT_LABELS[task.agent],
      title: task.title,
    }),
    // Only a request this reader can answer here is an alert: one waiting in
    // another client, or on somebody else's session, is news, not a task.
    badge: waitsOnReader(task)
      ? { count: task.pending.count, label: pending ?? undefined, testId: `dev-task-pending-${task.id}` }
      : undefined,
    id: task.id,
    kind: 'row',
    label: task.title,
    labelNode: (
      <span className="flex min-w-0 flex-1 flex-col justify-center gap-[1px] py-1">
        <span className="truncate text-[color:var(--tx)]">{task.title}</span>
        <span className="truncate text-xs font-normal text-[color:var(--tx3)]">{second}</span>
      </span>
    ),
    leading: { icon: AGENT_ICONS[task.agent] },
    prewarm: devTaskPath(task.computerId, task.id),
    selection: input.currentTaskId === task.id ? 'current' : undefined,
    testId: `dev-task-${task.id}`,
    title: input.t('row.title', { folder: task.root, program: EXECUTOR_CODING_AGENT_LABELS[task.agent] }),
    to: devTaskPath(task.computerId, task.id),
  }
}

const countOf = (rows: readonly DevTask[], input: DevMenuInput, stage: DevStage): SidebarMenuCount => ({
  label: input.t('stage.count', { count: rows.length, stage: input.t(`stage.${stage}`) }),
  text: String(rows.length),
})

/** What needs the reader first, then what is running. */
const activeItems = (input: DevMenuInput): SidebarMenuItem[] => {
  const rows = [...input.tasks.attention, ...input.tasks.running].map((task) => taskRow(task, input))
  if (rows.length) return rows
  const parked = input.tasks.idle.length + input.tasks.finished.length
  return [{
    id: 'dev-nothing-live',
    kind: 'note',
    text: input.t(parked ? 'empty.nothingLive' : 'empty.nothing'),
    tone: 'quiet',
  }]
}

/** The session list as it stands: the same rows, still loading, or failed. */
const sessionChildren = (
  input: DevMenuInput, items: () => SidebarMenuItem[], more?: DevMenuInput['more'],
): SidebarMenuChildren => {
  if (input.state.status === 'loading') return { label: input.state.label, status: 'loading' }
  if (input.state.status === 'error') {
    return {
      message: input.state.message,
      onRetry: input.state.onRetry,
      retryLabel: input.state.retryLabel,
      status: 'error',
    }
  }
  return { items: items(), more, status: 'ready' }
}

/**
 * Idle or Finished: a section of its own, closed until asked for and saying
 * how much is behind it. It is left out while it is empty, unless older work
 * may still be behind the page that was read — that is always Finished.
 */
const parkedGroup = (stage: 'idle' | 'finished', input: DevMenuInput): SidebarMenuGroup[] => {
  const rows = input.tasks[stage]
  const more = stage === 'finished' ? input.more : undefined
  if (input.state.status === 'ready' && !rows.length && !more) return []
  return [{
    header: {
      count: input.state.status === 'ready' && !more ? countOf(rows, input, stage) : undefined,
      label: input.t(`sections.${stage}`),
      startsCollapsed: true,
    },
    id: stage === 'idle' ? DEV_IDLE_GROUP : DEV_FINISHED_GROUP,
    items: sessionChildren(input, () => rows.map((task) => taskRow(task, input)), more),
  }]
}

/**
 * One computer: its name, and on the second line how much of this reader's
 * work is on it or why it cannot take any. A machine that is not answering
 * says so there, because the row's job is to tell a person whether to send
 * work to it.
 */
/**
 * A session waits on this reader when it holds a request they can answer
 * here: their own, not finished. The same rule badges the session's own row.
 */
const waitsOnReader = (task: DevTask): boolean =>
  task.stage === 'attention' && Boolean(task.pending?.answerable) && !task.shared

const computerRow = (computer: DevComputer, input: DevMenuInput): SidebarMenuItem => {
  const online = computer.status === 'online' || computer.status === 'draining'
  // How many of its sessions wait on the reader, said on the computer's row.
  const waiting = input.tasks.attention.filter((task) => task.computerId === computer.id && waitsOnReader(task)).length
  const line = online
    ? input.more || input.state.status !== 'ready' || computer.running === 0 ? input.t('monitor.online')
      : input.t('computer.running', { count: computer.running })
    : input.t(`presence.${computer.status}`)
  return {
    ariaLabel: input.t('computer.label', { name: computer.name, readings: line }),
    badge: waiting ? {
      count: waiting, label: input.t('computer.waiting', { count: waiting }), testId: `dev-computer-waiting-${computer.id}`,
    } : undefined,
    id: `dev-computer-${computer.id}`,
    kind: 'row',
    label: computer.name,
    labelNode: (
      <span className="flex min-w-0 flex-1 flex-col justify-center gap-[1px] py-1">
        <span className="truncate text-[color:var(--tx)]">{computer.name}</span>
        <span className="truncate text-xs font-normal text-[color:var(--tx3)]">{line}</span>
      </span>
    ),
    leading: <ComputerStatusIcon status={computer.status} />,
    prewarm: input.computerPath(computer.id),
    selection: input.currentComputerId === computer.id ? 'current' : undefined,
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

/**
 * No computer and no work: the session sections would only say that nothing
 * runs on computers the reader does not have, so the column is the two pages
 * and the one fact. Loading or failed reads keep their sections, because then
 * nobody knows yet.
 */
const nothingConnected = (input: DevMenuInput): boolean =>
  input.computersState.status === 'ready' && !input.computers.length && input.state.status === 'ready'
  && !input.more && Object.values(input.tasks).every((rows) => rows.length === 0)

export const buildDevMenuModel = (input: DevMenuInput): SidebarMenuModel => ({
  frame: 'aside',
  groups: [
    {
      header: { label: input.t('sections.computers') },
      id: DEV_COMPUTERS_GROUP,
      items: input.computersState.status === 'loading'
        ? { label: input.computersState.label, status: 'loading' }
        : { items: [{ id: 'dev-dashboard', kind: 'row', label: input.t('dashboard.title'),
          leading: { icon: 'computer' }, to: input.dashboardPath ?? '/dev/dashboard', testId: 'dev-dashboard',
          selection: input.dashboardCurrent ? 'current' : undefined },
          { id: 'dev-failing-ci', kind: 'row', label: input.t('dashboard.ci'),
            leading: { icon: 'code' }, to: '/dev/failing-ci', testId: 'dev-failing-ci',
            selection: input.ciCurrent ? 'current' : undefined }, ...computerItems(input)], status: 'ready' },
    },
    ...(nothingConnected(input) ? [] : [
      {
        header: { label: input.t('sections.active') },
        id: DEV_ACTIVE_GROUP,
        items: sessionChildren(input, () => activeItems(input)),
      },
      ...parkedGroup('idle', input),
      ...parkedGroup('finished', input),
    ]),
  ],
  id: 'dev',
  label: input.t('title'),
  scrollKey: 'dev',
})
