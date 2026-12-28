import type { T3DisplaySession, T3PartitionedSessions } from '../../../../../admin/src/lib/recent-t3-sessions'
import type { MenuCommand, MenuEntry, MenuInput } from '../menu-model'

/** Only the current team's authorised snapshot is searched. No drafts or message bodies enter the menu. */
export const threadFilters = (sessions: T3PartitionedSessions, input: MenuInput) => {
  const words = input.copy.dev.t3
  const search = input.filters?.get('filter:search') ?? ''
  const needle = search.trim().toLocaleLowerCase(input.locale)
  const commands: MenuCommand[] = [{ id: 'filter:search', role: 'search', label: words.search, disabled: false }]
  const select = (id: string, label: string, icon: string, options: Map<string, string>) => {
    const selected = input.filters?.get(id) ?? ''
    const value = options.has(selected) ? selected : ''
    if (options.size > 1 || value) {
      const choices = [...options].sort((a, b) => a[1].localeCompare(b[1], input.locale))
      choices.unshift(['', label])
      commands.push({
        id, role: 'menu', label: options.get(value) ?? label, icon, disabled: false,
        items: choices.map(([key, name]) => ({
          id: id + ':' + key, label: name, disabled: false, ...(key === value ? { icon: 'check' } : {}),
        })),
      })
    }
    return value
  }
  const computers = new Map<string, string>()
  const projects = new Map<string, string>()
  for (const row of sessions.all) {
    computers.set(row.executorId, row.machine)
    if (row.projectTitle) projects.set(row.projectTitle, row.projectTitle)
  }
  const machine = select('filter:machine', words.computers, 'computer', computers)
  const project = select('filter:project', words.projects, 'folder', projects)
  const matches = (row: T3DisplaySession) =>
    (!machine || machine === row.executorId) && (!project || project === row.projectTitle) &&
    (!needle || [row.title || input.copy.dev.untitled, row.machine, row.projectTitle, row.branch,
      row.group?.name, row.provider, row.model].some(text => text?.toLocaleLowerCase(input.locale).includes(needle)))
  const filtered: T3PartitionedSessions = {
    all: sessions.all.filter(matches), active: sessions.active.filter(matches),
    working: sessions.working.filter(matches), snoozed: sessions.snoozed.filter(matches),
    settled: sessions.settled.filter(matches), archived: sessions.archived.filter(matches),
  }
  const controls: MenuEntry = {
    kind: 'filters', id: 'dev-t3-filters', title: words.search, depth: 0, hint: search, commands,
  }
  return { filtered, controls, searching: Boolean(needle || machine || project) }
}
