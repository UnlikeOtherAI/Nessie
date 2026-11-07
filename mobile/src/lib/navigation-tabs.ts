import { TABS, type TabDef } from './tabs'

const builtinTabs: TabDef[] = [...TABS,
  { key: 'finance', title: 'Finance', path: '/finance', sfSymbol: 'dollarsign.circle', materialIcon: 'payments' },
  { key: 'dev', title: 'Computers', path: '/dev', sfSymbol: 'terminal', materialIcon: 'terminal' },
]

/** The hosted admin supplies authorized destinations, never arbitrary URLs or native icons. */
export const parseNavigationTabs = (value: unknown): TabDef[] | null => {
  if (!Array.isArray(value) || value.length < 1 || value.length > 80) return null
  const tabs: TabDef[] = []
  const seen = new Set<string>()
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') return null
    const { id, path, title } = entry as Record<string, unknown>
    if (typeof id !== 'string' || typeof path !== 'string' || typeof title !== 'string'
      || !title.trim() || title.length > 300 || seen.has(id)) return null
    const builtin = builtinTabs.find(tab => tab.key === id && tab.path === path)
    const projectId = /^project:([0-9a-f-]{36})$/i.exec(id)?.[1]
    const project = projectId && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(projectId)
      && path === `/projects/${projectId}` ? TABS.find(tab => tab.key === 'projects') : undefined
    const template = builtin ?? project
    if (!template) return null
    tabs.push({ ...template, ...(project ? { sfSymbol: 'arrow.up.forward.square' as const, materialIcon: 'shortcut' as const } : {}),
      key: id as TabDef['key'], path, title })
    seen.add(id)
  }
  return seen.has('channels') ? tabs : null
}

export const navigationTabIndex = (tabs: readonly TabDef[], section: string, path?: string | null): number => {
  const shortcut = path ? tabs.findIndex(tab => tab.key.startsWith('project:')
    && (path === tab.path || path.startsWith(`${tab.path}/`) || path.startsWith(`${tab.path}?`))) : -1
  const index = shortcut < 0 ? tabs.findIndex(tab => tab.key === section) : shortcut
  return index < 0 ? Math.max(0, tabs.findIndex(tab => tab.key === 'channels')) : index
}
