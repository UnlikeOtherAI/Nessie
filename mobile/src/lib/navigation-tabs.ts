import { TABS, type TabDef } from './tabs'
import { CustomThemeLogoDataUriSchema } from '@nessie/schemas/custom-theme'

const projectIcon = (value: unknown): value is string => {
  if (typeof value !== 'string' || value.length > 48 * 1024 || !CustomThemeLogoDataUriSchema.safeParse(value).success) return false
  try {
    const header = Uint8Array.from(atob(value.slice(value.indexOf(',') + 1, value.indexOf(',') + 45)), char => char.charCodeAt(0))
    const view = new DataView(header.buffer)
    return view.getUint32(8) === 13 && view.getUint32(12) === 0x49484452
      && view.getUint32(16) > 0 && view.getUint32(16) <= 96 && view.getUint32(20) > 0 && view.getUint32(20) <= 96
  } catch { return false }
}

const builtinTabs: TabDef[] = [...TABS,
  { key: 'finance', title: 'Finance', path: '/finance', sfSymbol: 'dollarsign.circle', materialIcon: 'payments' },
  { key: 'dev', title: 'Computers', path: '/dev', sfSymbol: 'terminal', materialIcon: 'terminal' },
]

/** The hosted admin supplies fixed internal destinations and bounded project pictures. */
export const parseNavigationTabs = (value: unknown): TabDef[] | null => {
  if (!Array.isArray(value) || value.length < 1 || value.length > 80) return null
  const tabs: TabDef[] = []
  const seen = new Set<string>()
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') return null
    const { id, path, title, iconDataUri } = entry as Record<string, unknown>
    if (typeof id !== 'string' || typeof path !== 'string' || typeof title !== 'string'
      || !title.trim() || title.length > 300 || seen.has(id)) return null
    const builtin = builtinTabs.find(tab => tab.key === id && tab.path === path)
    const projectId = /^project:([0-9a-f-]{36})$/i.exec(id)?.[1]
    const project = projectId && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(projectId)
      && path === `/projects/${projectId}` ? TABS.find(tab => tab.key === 'projects') : undefined
    const template = builtin ?? project
    if (!template) return null
    if (iconDataUri !== undefined && (!project || !projectIcon(iconDataUri))) return null
    tabs.push({ ...template, ...(typeof iconDataUri === 'string' ? { iconDataUri } : {}),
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
