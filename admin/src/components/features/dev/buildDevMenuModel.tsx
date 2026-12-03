import type { TFunction } from 'i18next'

import { groupExpansionId, type SidebarMenuItem, type SidebarMenuModel } from '../../shared/sidebar-menu'
import type { DevComputer } from '../../../lib/dev-work'
import { ComputerStatusIcon } from './ComputerStatusIcon'

export const DEV_COMPUTERS_GROUP = 'dev-computers'
export const DEV_WORKING_GROUP = 'dev-working'
export const DEV_SETTLED_GROUP = 'dev-settled'
export const DEV_FOLDS = [DEV_COMPUTERS_GROUP, DEV_WORKING_GROUP, DEV_SETTLED_GROUP].map(groupExpansionId)
export const DEV_SETTLED_FOLD = groupExpansionId(DEV_SETTLED_GROUP)

type DevMenuInput = {
  computers: readonly DevComputer[]
  computerPath: (computerId: string) => string
  computersState: { status: 'ready' } | { status: 'loading'; label: string }
  currentComputerId: string | null
  dashboardCurrent?: boolean
  dashboardPath?: string
  ciCurrent?: boolean
  sessionCountsComplete: boolean
  t: TFunction<'dev'>
}

/**
 * One computer: its name, and on the second line how much of this reader's
 * work is on it or why it cannot take any. A machine that is not answering
 * says so there, because the row's job is to tell a person whether to send
 * work to it.
 */
const computerRow = (computer: DevComputer, input: DevMenuInput): SidebarMenuItem => {
  const online = computer.status === 'online' || computer.status === 'draining'
  const line = online
    ? !input.sessionCountsComplete || computer.running === 0 ? input.t('monitor.online')
      : input.t('computer.running', { count: computer.running })
    : input.t(`presence.${computer.status}`)
  return {
    ariaLabel: input.t('computer.label', { name: computer.name, readings: line }),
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

export const buildDevMenuModel = (input: DevMenuInput): SidebarMenuModel => ({
  frame: 'aside',
  groups: [{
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
  }],
  id: 'dev',
  label: input.t('title'),
  scrollKey: 'dev',
})
