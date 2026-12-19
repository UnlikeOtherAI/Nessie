import { label, record, records, string } from './conversation-model'

export type RoomTab = 'messages' | 'files' | 'conversations'
export type Section = { value: string; title: string }

const uuid = '[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}'
const room = new RegExp('^/channels/(' + uuid + ')(?:/threads/(' + uuid + ')(?:/replies/(' + uuid + '))?)?/?$', 'i')

function nativeTab(id: string): id is RoomTab {
  return id === 'messages' || id === 'files' || id === 'conversations'
}

export function roomLocation(address: string) {
  const [path, query, extra] = address.split('?')
  const match = room.exec(path)
  if (!match || extra !== undefined) return
  const tab = query?.slice(4)
  if (query !== undefined && (match[3] || !query.startsWith('tab=') || !tab || !nativeTab(tab))) return
  return {
    kind: 'room' as const, channelId: match[1].toLowerCase(),
    threadId: match[2]?.toLowerCase(), rootId: match[3]?.toLowerCase(),
    ...(tab && nativeTab(tab) ? { tab } : {}),
  }
}

/** The publisher keys its picker by room path, even for a grant opened directly on a native tab. */
export function sectionModel(value: unknown, path: string) {
  const panel = record(value)
  if (panel.id !== path.split('?')[0] || !Array.isArray(panel.controls)) return null
  return { id: panel.id, controls: records(panel.controls) }
}

export function roomSections(panel: ReturnType<typeof sectionModel>, address: string, agentDm: boolean): Section[] {
  const room = roomLocation(address)
  if (!panel || !room || room.rootId || panel.id !== address.split('?')[0]) return []
  return panel.controls.flatMap(control => {
    const value = string(control.id)
    const title = label(control)
    if (!value || !title || control.disabled || control.role !== 'choice') return []
    if (value === 'conversations' && !agentDm) return []
    return [{ value, title }]
  })
}

/** Never fall through to reading messages while the conversation picker is loading.
 * Native menus have no Tree children. A verified DM can open its own list locally. */
export function roomTabs(choices: Section[], conversation: boolean, title: string) {
  const other = choices.filter(choice => choice.value !== 'conversations')
  if (!conversation) return other
  const list = choices.find(choice => choice.value === 'conversations') ?? { value: 'conversations', title }
  return [list, ...other]
}

/** Re-read the published choices on every press. Only the page can open a hosted section. */
export function chooseSection(sections: Section[], value: string, select: (tab: RoomTab) => void,
  action: (id: string, value: string) => void) {
  if (!sections.some(item => item.value === value)) return
  if (nativeTab(value)) select(value)
  else action('channel-section', value)
}
