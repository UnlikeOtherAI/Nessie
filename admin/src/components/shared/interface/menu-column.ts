import type { MenuAction, MenuColumn, MenuCommand, MenuEntry } from '../../../lib/interface/catalogue.generated'
import { menuArtwork, menuPresence } from './menu-artwork'
import { menuEntryFor, menuReorders, type MenuControlItem } from './menu-entry'

const ids = new WeakMap<HTMLElement, string>()
function elementId(element: HTMLElement) {
  let id = ids.get(element)
  if (!id) { id = crypto.randomUUID(); ids.set(element, id) }
  return id
}

const privateMarker = '[data-nessie-private],[data-nessie-site-agent-ignore]'
/** What a page tool may read. */
export const isPublicMenuEntry = (element: HTMLElement) =>
  !element.closest(privateMarker) && !element.querySelector(privateMarker)

/** A group's `privateContent` is kept from page tools, not from the reader's own app, which draws the same list. */
const webOnlyMarker = '[data-nessie-private]:not([data-nessie-private="session-list"]),[data-nessie-site-agent-ignore]'
const isNativeMenuEntry = (element: HTMLElement) =>
  !element.closest(webOnlyMarker) && !element.querySelector(privateMarker)

export const columnEntries = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>('[data-menu-item]')].filter(element =>
    element.closest('[data-sidebar-menu]') === root)

const visibleInColumn = (element: HTMLElement, navigation: HTMLElement) => {
  if (!navigation.contains(element) || !element.getClientRects().length) return false
  // The adapter can read this inert navigation while the native list has focus.
  // Hidden or inert descendants and ancestors still fence their own controls.
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    if (node.hidden || (node !== navigation && (node.inert || node.getAttribute('aria-hidden') === 'true'))) return false
    const style = getComputedStyle(node)
    if (style.display === 'none' || style.visibility !== 'visible' || style.opacity === '0') return false
  }
  return true
}

/** Read the bindings supplied by the current render, including mounted asynchronous branches.
 * Geometry and control anchors are web-adapter details and stay outside the model. */
export function readMenuColumn(root: HTMLElement, navigation: HTMLElement, id: string, label: string) {
  const commands = new Map<string, () => void>()
  const moves = new Map<string, { list: HTMLElement; rowId: string }>()
  const entryIdsByList = new Map<HTMLElement, Map<string, string>>()
  const entries: MenuEntry[] = []
  const serializeActions = (prefix: string, source: MenuControlItem[]): MenuAction[] =>
    source.map((item, index) => {
      const actionKey = `${prefix}/${index}:${item.id}`
      const disabled = item.disabled === true
      const nested = item.items?.length ? serializeActions(actionKey, item.items) : undefined
      if (!disabled && !nested) commands.set(actionKey, item.onPress)
      return {
        id: actionKey,
        label: item.label,
        ...(item.icon ? { icon: item.icon } : undefined),
        ...(item.danger ? { danger: true } : undefined),
        disabled,
        ...(nested ? { items: nested } : undefined),
      }
    })
  for (const element of columnEntries(root)) {
    if (!visibleInColumn(element, navigation)) continue
    const binding = menuEntryFor(element)
    // A private entry or an inline editor keeps the column in WebKit.
    if (!binding || !isNativeMenuEntry(element)) return null
    const rowKey = elementId(element)
    const controls: MenuCommand[] = binding.controls.map((control, index) => {
      const button = control.selector ? element.querySelector<HTMLElement>(control.selector) : element
      const domDisabled = !button || Boolean(button.closest(':disabled,[aria-disabled="true"]'))
        || !visibleInColumn(button, navigation)
      const hasNativeItems = Boolean(control.items?.length)
      const disabled = control.disabled === true || (!hasNativeItems && !control.onPress && domDisabled)
      const key = button && !hasNativeItems && !control.onPress
        ? elementId(button)
        : `${rowKey}/${control.role}:${index}`
      const items = hasNativeItems ? serializeActions(key, control.items!) : undefined
      if (!disabled && !items) {
        if (control.onPress) {
          commands.set(key, control.onPress)
        } else if (button) {
          commands.set(key, () => {
            if (navigation.contains(button)) {
              button.scrollIntoView({ block: 'nearest' })
              button.click()
            }
          })
        }
      }
      return {
        id: key,
        label: control.label,
        role: control.role,
        ...(control.icon ? { icon: control.icon } : undefined),
        ...(control.danger ? { danger: true } : undefined),
        disabled,
        ...(items ? { items } : undefined),
      }
    })
    const key = rowKey
    const list = element.closest<HTMLElement>('.sidebar-menu-list')
    const row = element.closest<HTMLElement>('[data-sidebar-reorder-id]')
    const movable = binding.content.kind === 'row' && row?.dataset.sidebarReorderDisabled !== 'true'
      && row?.dataset.sidebarReorderId && list && list.contains(row) && menuReorders.has(list)
    if (movable) {
      const rowId = row.dataset.sidebarReorderId!
      moves.set(key, { list, rowId })
      let entryIds = entryIdsByList.get(list)
      if (!entryIds) {
        entryIds = new Map()
        entryIdsByList.set(list, entryIds)
      }
      entryIds.set(rowId, key)
    }
    const artwork = binding.content.kind === 'row' && !binding.content.icon ? menuArtwork(element) : {}
    const presence = binding.content.kind === 'row' ? menuPresence(element) : undefined
    const context = binding.context?.length ? serializeActions(`${key}#context`, binding.context) : undefined
    entries.push({
      ...binding.content, ...artwork, ...(presence ? { presence } : null), id: key, commands: controls,
      ...(context ? { context } : null), reorderGroup: movable ? elementId(list) : undefined,
    })
  }
  const model: MenuColumn = { id, label, entries: entries.map(entry => {
    const source = moves.get(entry.id)
    const reorder = source && menuReorders.get(source.list)?.describe(source.rowId)
    if (!source || !reorder) return entry
    const targets = entryIdsByList.get(source.list)
    const actions = reorder.actions.flatMap(action => {
      const target = targets?.get(action.target)
      return target ? [{ ...action, target }] : []
    })
    return { ...entry, reorder: { ...reorder, actions } }
  }) }
  const move = (from: string, to: string) => {
    const source = moves.get(from), target = moves.get(to)
    return !!source && source.list === target?.list && menuReorders.get(source.list)?.move(source.rowId, target.rowId)
  }
  return { model, commands, move }
}
