import { TABS, type TabDef } from './tabs'

export const builtinTabs: readonly TabDef[] = [...TABS,
  { key: 'finance', title: 'Finance', path: '/finance', sfSymbol: 'dollarsign.circle', materialIcon: 'payments' },
  { key: 'dev', title: 'Computers', path: '/dev', sfSymbol: 'terminal', materialIcon: 'terminal' },
  { key: 'tables', title: 'Tables', path: '/tables', sfSymbol: 'tablecells', materialIcon: 'table-chart' },
]

// The title comes with the person's tabs. The address and the icon are fixed here.
export const familyTabs: readonly TabDef[] = [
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
  // What does not fit on a phone's bar, as a list of its own (`FamilyMorePage`).
  { key: 'family-more', title: '', path: '/family/more', sfSymbol: 'ellipsis', materialIcon: 'more-horiz' },
]

/** The tabs this person has, in their order. An entry names one of the known sections, never another address. */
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
