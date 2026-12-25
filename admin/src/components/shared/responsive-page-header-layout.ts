export type PageHeaderActionLayout = {
  id: string
  // Never collapses into More, whatever the width — for a control that carries
  // the screen's own state rather than firing an action, and would lose its
  // meaning as a menu row (the board's assignee filter names who the board is
  // narrowed to). `primary` holds the same position for the opposite reason.
  collapse?: 'auto' | 'never'
  primary?: boolean
  // A menu behind the same three dots as More. Once anything overflows the two
  // are one: its items stand in More, which takes its place in the row, so it
  // costs nothing and goes first.
  foldsIntoMore?: boolean
  priority: number
  width: number
}

type PageHeaderActionPartition = {
  overflowIds: string[]
  visibleIds: string[]
}

const actionRowWidth = (
  actions: PageHeaderActionLayout[],
  gap: number,
  moreWidth: number,
  includesOverflow: boolean,
): number => {
  const actionWidth = actions.reduce((total, action) => total + action.width, 0)
  const itemCount = actions.length + (includesOverflow ? 1 : 0)
  return actionWidth + (includesOverflow ? moreWidth : 0) + Math.max(0, itemCount - 1) * gap
}

// Keep the highest-priority actions visible, then add the overflow trigger to
// the same width budget. This stays separate from the React component so every
// header gets the exact same responsive policy and it can be tested without a
// DOM layout engine.
export const partitionPageHeaderActions = (
  actions: PageHeaderActionLayout[],
  availableWidth: number,
  moreWidth: number,
  gap = 8,
): PageHeaderActionPartition => {
  const visible = [...actions]
  const overflow = new Set<string>()

  while (actionRowWidth(visible, gap, moreWidth, overflow.size > 0) > availableWidth) {
    const next = visible
      .filter((action) => !action.primary && action.collapse !== 'never')
      .sort((left, right) => Number(Boolean(right.foldsIntoMore)) - Number(Boolean(left.foldsIntoMore))
        || left.priority - right.priority)[0]
    if (!next) break
    overflow.add(next.id)
    visible.splice(visible.findIndex((action) => action.id === next.id), 1)
  }

  return {
    visibleIds: actions.filter((action) => !overflow.has(action.id)).map((action) => action.id),
    overflowIds: actions.filter((action) => overflow.has(action.id)).map((action) => action.id),
  }
}
