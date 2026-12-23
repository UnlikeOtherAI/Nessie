import { TABS, type TabDef } from './tabs'

const builtinTabs: TabDef[] = [...TABS,
  { key: 'finance', title: 'Finance', path: '/finance', sfSymbol: 'dollarsign.circle', materialIcon: 'payments' },
  { key: 'dev', title: 'Computers', path: '/dev', sfSymbol: 'terminal', materialIcon: 'terminal' },
  { key: 'tables', title: 'Tables', path: '/tables', sfSymbol: 'tablecells', materialIcon: 'table-chart' },
]

// Only the published title is supplied by the web; destinations and icons stay native-owned.
const familyTabs: TabDef[] = [
  { key: 'family-home', title: '', path: '/family', sfSymbol: 'house', materialIcon: 'home' },
  { key: 'family-chat', title: '', path: '/family/chat', sfSymbol: 'bubble.left', materialIcon: 'chat-bubble-outline' },
  { key: 'family-lists', title: '', path: '/family/lists', sfSymbol: 'checklist', materialIcon: 'checklist' },
  { key: 'family-calendar', title: '', path: '/family/calendar', sfSymbol: 'calendar', materialIcon: 'calendar-today' },
  { key: 'family-notes', title: '', path: '/family/notes', sfSymbol: 'note.text', materialIcon: 'note' },
  { key: 'family-helpers', title: '', path: '/family/helpers', sfSymbol: 'face.smiling', materialIcon: 'sentiment-satisfied' },
  { key: 'family-safe', title: '', path: '/family/safe', sfSymbol: 'lock', materialIcon: 'lock-outline' },
  { key: 'family-parents', title: '', path: '/family/parents', sfSymbol: 'person.2', materialIcon: 'people-outline' },
  { key: 'family-me', title: '', path: '/family/me', sfSymbol: 'person', materialIcon: 'person-outline' },
  { key: 'family-help', title: '', path: '/family/help', sfSymbol: 'questionmark.circle', materialIcon: 'help-outline' },
]

/**
 * Every section a `nessie:screen` message may name: the work sections and the
 * family's, from the same closed lists the tab parser accepts. Published to
 * the admin as `screenSections` (native-shell.ts) and enforced by
 * `isScreenMessage` (native-shell-message.ts).
 */
export const SCREEN_SECTIONS: readonly TabDef['key'][] = [...builtinTabs, ...familyTabs].map(tab => tab.key)

/** The hosted admin supplies authorized destinations, never arbitrary URLs or native icons. */
export const parseNavigationTabs = (value: unknown): TabDef[] | null => {
  if (!Array.isArray(value) || value.length < 1 || value.length > 80) return null
  const tabs: TabDef[] = []
  const seen = new Set<string>()
  let family: boolean | undefined
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') return null
    const { id, path, title } = entry as Record<string, unknown>
    if (typeof id !== 'string' || typeof path !== 'string' || typeof title !== 'string'
      || !title.trim() || title.length > 300 || seen.has(id)) return null
    const builtin = builtinTabs.find(tab => tab.key === id && tab.path === path)
    const familyTab = familyTabs.find(tab => tab.key === id && tab.path === path)
    const projectId = /^project:([0-9a-f-]{36})$/i.exec(id)?.[1]
    const project = projectId && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(projectId)
      && path === `/projects/${projectId}` ? TABS.find(tab => tab.key === 'projects') : undefined
    const template = familyTab ?? builtin ?? project
    if (!template) return null
    const isFamily = familyTab !== undefined
    if (family !== undefined && family !== isFamily) return null
    family = isFamily
    tabs.push({ ...template, key: id as TabDef['key'], path, title })
    seen.add(id)
  }
  return seen.has(family ? 'family-home' : 'channels') ? tabs : null
}

export const navigationTabIndex = (tabs: readonly TabDef[], section: string, path?: string | null): number => {
  const shortcut = path ? tabs.findIndex(tab => tab.key.startsWith('project:')
    && (path === tab.path || path.startsWith(`${tab.path}/`) || path.startsWith(`${tab.path}?`))) : -1
  const index = shortcut < 0 ? tabs.findIndex(tab => tab.key === section) : shortcut
  const home = tabs.some(tab => tab.key === 'family-home') ? 'family-home' : 'channels'
  return index < 0 ? Math.max(0, tabs.findIndex(tab => tab.key === home)) : index
}
