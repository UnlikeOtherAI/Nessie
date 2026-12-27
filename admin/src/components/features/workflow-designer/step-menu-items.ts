import type { ContextMenuItem } from '../../overlays/ContextMenu'
import type { StepMenuGroup, StepMenuItem } from '../../../lib/workflow-designer/types'
import type { CanvasPoint } from '../../../lib/workflow-designer/viewport'

/**
 * The Add step menu (docs/standards/workflow-designer.md → "Adding a step"):
 * one shared context menu whose first level is the kinds of step —
 * Triggers, Tools, Transform, Classifier, Agents — and whose second level is the steps of
 * that kind, so the list is never long. It opens where the work is: at a
 * right-click or long press on the canvas, beside the "+" on a step's open
 * output, or from the empty canvas's own button. Which of those opened it is
 * the `target`, and decides where the chosen step lands.
 */

export type StepMenuTarget =
  /** A right-click or long press on the background: the step lands there. */
  | { kind: 'canvas'; point: CanvasPoint }
  /** The keyboard: the middle of the view. */
  | { kind: 'center' }
  /** A palette tile: that kind's steps, landing in the middle of the view. */
  | { kind: 'palette'; group: string }
  /** The "+" on a step's open output — a classifier's is an outcome's: placed after it and connected. */
  | { kind: 'after'; nodeId: string; port?: string }
  /** A right-click or long press on a step: the step's own actions. */
  | { kind: 'node'; nodeId: string }

type Translate = (key: string, options?: Record<string, unknown>) => string

const row = (
  group: StepMenuGroup,
  item: StepMenuItem,
  onSelect: (item: StepMenuItem) => void,
  t: Translate,
): ContextMenuItem => {
  const label = group.key === 'trigger' ? t(`triggerType.${item.key}`, { defaultValue: item.label }) : item.label
  return {
    // The trigger kind is useful on a renamed node, but already names its menu choice.
    detail: item.detail === label ? undefined : item.detail,
    iconName: item.icon,
    id: `${group.key}:${item.key}`,
    kind: 'item',
    label,
    onSelect: () => onSelect(item),
  }
}

/** One kind's steps: its rows, a note when it has none, and its doorway out. */
const groupChildren = (
  group: StepMenuGroup,
  onSelect: (item: StepMenuItem) => void,
  t: Translate,
): ContextMenuItem[] => {
  const rows = group.items.map((item) => row(group, item, onSelect, t))
  const children: ContextMenuItem[] = [...rows]
  if (rows.length === 0 && group.emptyLabel) {
    children.push({ kind: 'heading', label: group.emptyLabel })
  }
  if (group.createItem) {
    const createItem = group.createItem
    if (rows.length > 0) children.push({ kind: 'separator' })
    children.push({
      iconName: createItem.icon,
      id: `${group.key}:${createItem.key}`,
      kind: 'item',
      label: createItem.label,
      onSelect: () => onSelect(createItem),
    })
  }
  return children
}

/** A palette tile's flyout: the kind's name, then its steps. */
export const buildStepGroupItems = (
  group: StepMenuGroup,
  onSelect: (item: StepMenuItem) => void,
  t: Translate,
): ContextMenuItem[] => [{ kind: 'heading', label: group.label }, ...groupChildren(group, onSelect, t)]

export const buildStepMenuItems = (
  groups: StepMenuGroup[],
  onSelect: (item: StepMenuItem) => void,
  t: Translate,
  options: { allowTriggers: boolean },
): ContextMenuItem[] => {
  const items: ContextMenuItem[] = [{ kind: 'heading', label: t('addStep') }]
  for (const group of groups) {
    // Nothing runs before a trigger, so a step placed after another is never one.
    if (group.key === 'trigger' && !options.allowTriggers) continue
    const rows = group.items.map((item) => row(group, item, onSelect, t))
    // A kind with one step and no doorway is that step: the converter.
    if (rows.length === 1 && !group.createItem && rows[0]?.kind === 'item') {
      items.push({ ...rows[0], label: group.label })
      continue
    }
    const children = groupChildren(group, onSelect, t)
    items.push({
      detail: rows.length > 0 ? String(rows.length) : undefined,
      iconName: group.icon,
      id: group.key,
      items: children,
      kind: 'submenu',
      label: group.label,
    })
  }
  return items
}

/** A step's own actions, from a right-click or long press on it. */
export const buildNodeMenuItems = (
  node: { id: string; label: string },
  actions: { onOpenSettings: () => void; onRemove: () => void },
  t: Translate,
): ContextMenuItem[] => [
  { kind: 'heading', label: node.label },
  { iconName: 'sliders', id: 'open-settings', kind: 'item', label: t('openStepSettings'), onSelect: actions.onOpenSettings },
  { kind: 'separator' },
  { destructive: true, iconName: 'trash', id: 'remove', kind: 'item', label: t('removeStep'), onSelect: actions.onRemove },
]
