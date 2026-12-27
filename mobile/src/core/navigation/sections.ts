import { isAdminRole } from '@nessie/schemas/membership-roles'
import { NATIVE_UUID_RE } from '@nessie/screen-bar'
import { FAMILY_PARENTS_PLAN } from '../../../../admin/src/navigation/family-paths'
import type { MeResponse } from '../contract'
import { NATIVE_MORE_TAB_INDEX } from '../../lib/compact-native-tab-navigation'
import { builtinTabs } from '../../lib/navigation-tabs'
import type { TabDef, TabKey } from '../../lib/tabs'
import { pathnameOf } from './address'
import type { NavigationCopy } from './copy'
import { familyNavigation } from './family-tabs'
import { familyAddressOf, matchSurface, orderedNavigation } from './surfaces'

/** A project a person keeps in the tab bar. */
export type ShortcutProject = {
  id: string; name: string; archivedAt?: string | null
  viewerCanWrite?: boolean
  avatarAttachmentId?: string | null; avatarEmoji?: string | null
}

export type NavigationFacts = {
  /** `GET /api/v1/tasks/projects`; undefined until the read lands. */
  projects?: readonly ShortcutProject[]
  /** Family only: whether this person keeps the Safe. Undefined until known. */
  keepsSafe?: boolean
  /** Whether they manage the team's people. Asked only when somebody without Admin opens that page. */
  managesPeople?: boolean
}

export type Sections = {
  tabs: TabDef[]
  /** How many tabs stand in the bar before More. */
  barCount: number
  /** The projects standing in the bar as tabs of their own, whose pictures the bar shows. */
  shortcuts: readonly ShortcutProject[]
  /** Where an address that may not be opened lands instead. */
  home: string
  /** The address to open for one that was asked for, after the team's own sections are applied. */
  landing(address: string): string
  /** Whether the team keeps this person out of the section of this address. */
  denies(address: string): boolean
}

const WORK_ORDER: readonly TabKey[] = [
  'channels', 'comms', 'finance', 'projects', 'dev', 'knowledge', 'admin', 'search',
]
type WorkTitle = keyof NavigationCopy['tabs']

/** Every team has Channels and Docs; the others are the team's to switch off. */
const ALWAYS: ReadonlySet<string> = new Set(['channels', 'knowledge'])

export const sectionAllowed = (me: MeResponse, section: string): boolean => {
  const allowed: readonly string[] | undefined = me.context.allowedSections
  return allowed === undefined || ALWAYS.has(section) || allowed.includes(section)
}

export const savedOrder = (me: MeResponse): readonly string[] =>
  me.user.preferences?.navigationSections?.[me.context.teamId] ?? []

/** Stored ids are preferences, never an entitlement: only a project the API still lists is offered. */
const shortcutsOf = (me: MeResponse, projects: readonly ShortcutProject[]): ShortcutProject[] =>
  sectionAllowed(me, 'projects')
    ? savedOrder(me).flatMap(id => projects.filter(item => `project:${item.id}` === id && !item.archivedAt)) : []

const shortcutTabs = (shortcuts: readonly ShortcutProject[]): TabDef[] => {
  const template = builtinTabs.find(tab => tab.key === 'projects')
  return template ? shortcuts.map(project => ({
    ...template, key: `project:${project.id}` as const, title: project.name, path: `/projects/${project.id}`,
  })) : []
}

/** The one Admin page somebody may open who manages the team's people and has no Admin section. */
export const PEOPLE_PAGE = '/admin/people'

/** One schedule or trigger, opened from its conversation. The API decides whether it is this person's. */
const isTriggerPage = (path: string): boolean => {
  const [prefix, id] = path.split('/triggers/', 2)
  return prefix === '/admin/automations' && id !== undefined && NATIVE_UUID_RE.test(id)
}

/** Your settings belongs to the person, so a team without Admin has it too (`SectionFeatureGate.tsx`). */
const isPersonal = (path: string): boolean => path === '/settings' || path.startsWith('/settings/')

const workSections = (me: MeResponse, copy: NavigationCopy, facts: NavigationFacts): Sections => {
  const tabs = WORK_ORDER.flatMap(key => {
    const tab = builtinTabs.find(item => item.key === key)
    return tab && sectionAllowed(me, key) ? [{ ...tab, title: copy.tabs[key as WorkTitle] }] : []
  })
  const shortcuts = shortcutsOf(me, facts.projects ?? [])
  const sectionOf = (address: string) => matchSurface(pathnameOf(address))?.surface.section
  const denies = (address: string): boolean => {
    const path = pathnameOf(address)
    const section = sectionOf(address)
    if (section === undefined || section.startsWith('family-') || isPersonal(path)) return false
    if (path === PEOPLE_PAGE && facts.managesPeople) return false
    // Only a reader comes from a conversation. An administrator's own sections decide for them.
    if (isTriggerPage(path) && !me.user.roleIds.some(isAdminRole)) return false
    return !sectionAllowed(me, section)
  }
  return {
    shortcuts, denies,
    tabs: orderedNavigation([...tabs, ...shortcutTabs(shortcuts)]
      .map(tab => ({ id: tab.key as string, tab })), savedOrder(me)).map(({ tab }) => tab),
    barCount: NATIVE_MORE_TAB_INDEX,
    home: '/channels',
    landing: address => denies(address) || sectionOf(address)?.startsWith('family-') ? '/channels' : address,
  }
}

/** The team billing page's own two history screens, which the family's plan opens. */
const BILLING_HISTORY: ReadonlySet<string> = new Set(['/admin/billing/cycles', '/admin/billing/invoices'])

const familySections = (me: MeResponse, copy: NavigationCopy, facts: NavigationFacts): Sections => {
  const { tabs, barCount, section } = familyNavigation(me, copy, facts.keepsSafe)
  return {
    // A family's sections stand in their presentation's order, as on the web: nobody arranges them.
    tabs, barCount, home: '/family', shortcuts: [],
    // A family's own rules lead somewhere else without a word, as on the web.
    denies: () => false,
    landing: address => {
      const [pathname = '', search] = address.split('#', 1)[0]?.split(/\?(.*)/s, 2) ?? []
      if (BILLING_HISTORY.has(pathname)) return section(FAMILY_PARENTS_PLAN) ? address : '/family'
      // Alerts and notifications name work addresses; a family opens its own screen for them.
      const target = /^\/family(?:\/|$)/.test(pathname) ? address
        : familyAddressOf({ pathname, ...(search ? { search: `?${search}` } : {}) })
      return target !== null && section(pathnameOf(target)) ? target : '/family'
    },
  }
}

/** What this person may open, in their own order. The same rules as `useSectionFeatures` on the web. */
export const sectionsFor = (
  app: 'nessie' | 'family', me: MeResponse, copy: NavigationCopy, facts: NavigationFacts = {},
): Sections => app === 'family' ? familySections(me, copy, facts) : workSections(me, copy, facts)
