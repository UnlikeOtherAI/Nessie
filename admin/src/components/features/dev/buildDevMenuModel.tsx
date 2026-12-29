import type { DevWorkItem } from '@nessie/schemas'
import type { TFunction } from 'i18next'

import {
  groupExpansionId, type SidebarMenuGroup, type SidebarMenuItem, type SidebarMenuModel,
} from '../../shared/sidebar-menu'
import { DEEP_TEST_PATH } from '../deep-test/deep-test-paths'
import { T3Mark } from './T3ProviderIcons'
import { devTicketPath } from './work/DevWorkTable'
import { stageReasonText, ticketKey } from './work/dev-work-words'

export const DEV_NEEDS_YOU_GROUP = 'dev-needs-you'
export const DEV_TICKETS_GROUP = 'dev-tickets'
export const DEV_WORKING_GROUP = 'dev-working'
export const DEV_SETTLED_GROUP = 'dev-settled'
export const DEV_T3_GROUP = 'dev-t3-sessions'
/** The folds of T3 Code's own thread groups, one per project a person or an agent grouped. */
export const T3_GROUP_FOLD = 't3-group-'
export const DEV_FOLDS = [
  DEV_NEEDS_YOU_GROUP, DEV_TICKETS_GROUP, DEV_T3_GROUP, DEV_WORKING_GROUP, DEV_SETTLED_GROUP,
].map(groupExpansionId)
/** Folded until the reader opens them; what they leave open stays open. */
export const DEV_STARTS_FOLDED = [DEV_T3_GROUP, DEV_SETTLED_GROUP].map(groupExpansionId)

type DevMenuInput = {
  currentPath: string
  /** Where Work opens: the section root on a wide screen, its own page on a phone. */
  workPath: string
  work: { status: 'loading'; label: string } | { status: 'ready'; items: readonly DevWorkItem[] }
  t: TFunction<'dev'>
}

/** One ticket: its name, and under it its key and where its development stands. */
const ticketRow = (item: DevWorkItem, input: DevMenuInput): SidebarMenuItem => {
  const to = devTicketPath(item.taskId)
  const line = [ticketKey(item), stageReasonText(item.stageReason, input.t) ?? input.t(`workStage.${item.stage}`)]
    .filter(Boolean).join(' · ')
  return {
    ariaLabel: input.t('nav.ticket', { title: item.title, status: line }),
    id: `dev-ticket-${item.taskId}`,
    kind: 'row',
    label: item.title,
    labelNode: (
      <span className="flex min-w-0 flex-1 flex-col justify-center gap-[1px] py-1">
        <span className="truncate text-[color:var(--tx)]">{item.title}</span>
        <span className="truncate text-xs font-normal text-[color:var(--tx3)]">{line}</span>
      </span>
    ),
    leading: { icon: 'code' },
    plainHint: line,
    prewarm: to,
    selection: input.currentPath === to || input.currentPath.startsWith(`${to}/`) ? 'current' : undefined,
    testId: `dev-ticket-${item.taskId}`,
    to,
  }
}

const ticketGroups = (input: DevMenuInput): SidebarMenuGroup[] => {
  if (input.work.status === 'loading') return []
  const needsYou = input.work.items.filter(item => item.stage === 'needs_you')
  const rest = input.work.items.filter(item => item.stage !== 'needs_you')
  return [
    ...(needsYou.length ? [{
      header: { label: input.t('nav.needsYou') },
      id: DEV_NEEDS_YOU_GROUP,
      items: { items: needsYou.map(item => ticketRow(item, input)), status: 'ready' as const },
    }] : []),
    ...(rest.length ? [{
      header: { label: input.t('nav.tickets') },
      id: DEV_TICKETS_GROUP,
      items: { items: rest.map(item => ticketRow(item, input)), status: 'ready' as const },
    }] : []),
  ]
}

/**
 * Dev's menu: its pages, then the tickets being developed, the ones
 * waiting on the reader first. The coding sessions on the reader's computers
 * follow, added by the shared session catalog.
 */
export const buildDevMenuModel = (input: DevMenuInput): SidebarMenuModel => ({
  frame: 'aside',
  groups: [{
    id: 'dev-pages',
    items: input.work.status === 'loading' ? { label: input.work.label, status: 'loading', items: pages(input) }
      : { items: pages(input), status: 'ready' },
  }, ...ticketGroups(input)],
  id: 'dev',
  label: input.t('title'),
  scrollKey: 'dev',
})

const pages = (input: DevMenuInput): SidebarMenuItem[] => [
  { id: 'dev-work', kind: 'row', label: input.t('work.title'), leading: { icon: 'code' }, testId: 'dev-work',
    to: input.workPath,
    selection: input.currentPath === '/dev' || input.currentPath === '/dev/work' ? 'current' : undefined },
  { id: 'dev-machines', kind: 'row', label: input.t('machines.title'), leading: { icon: 'computer' },
    testId: 'dev-machines', to: '/dev/machines',
    selection: input.currentPath === '/dev/machines' || input.currentPath.startsWith('/dev/computers/')
      || input.currentPath.startsWith('/dev/builds/')
      ? 'current' : undefined },
  { id: 'dev-sessions', kind: 'row', label: input.t('nav.sessions'), leading: <T3Mark />,
    testId: 'dev-sessions', to: '/dev/sessions',
    selection: input.currentPath === '/dev/sessions' ? 'current' : undefined },
  { id: 'dev-builderella', kind: 'row', label: input.t('builderella.title'), leading: { icon: 'code' },
    testId: 'dev-builderella', to: '/dev/builderella',
    selection: input.currentPath === '/dev/builderella' ? 'current' : undefined },
  { id: 'dev-failing-ci', kind: 'row', label: input.t('dashboard.ci'), leading: { icon: 'list' },
    testId: 'dev-failing-ci', to: '/dev/failing-ci',
    selection: input.currentPath === '/dev/failing-ci' ? 'current' : undefined },
  { id: 'dev-deeptest', kind: 'row', label: input.t('nav.deepTest'), leading: { icon: 'shieldAlert' },
    testId: 'dev-deeptest', to: DEEP_TEST_PATH,
    selection: input.currentPath === DEEP_TEST_PATH || input.currentPath.startsWith(`${DEEP_TEST_PATH}/`)
      ? 'current' : undefined },
  { id: 'dev-model-preferences', kind: 'row', label: input.t('modelPreferences.title'),
    leading: { icon: 'listOrdered' }, testId: 'dev-model-preferences', to: '/dev/model-preferences',
    selection: input.currentPath === '/dev/model-preferences' ? 'current' : undefined },
]
