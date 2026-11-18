// What a key does in the grid, decided from the key alone and whether a cell
// is being edited: click selects; Enter, F2, typing or a double-click edits;
// Enter saves and moves down, Tab saves and moves right, Escape abandons;
// arrow keys move. docs/plans/2026-11-17-team-databases/interface.md → "Editing"

/** A cell by its place on screen: the row's index among the rows shown, the column's among the columns shown. */
export type GridCell = { row: number; col: number }

/** A block of cells from one corner to the other, as Shift and the arrows stretch it. */
export type GridRange = { anchor: GridCell; focus: GridCell }

export type GridBounds = { rows: number; cols: number }

export type GridKey = {
  key: string
  shiftKey?: boolean
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
}

export type GridKeyAction =
  | { kind: 'move'; drow: number; dcol: number; extend: boolean }
  | { kind: 'home' | 'end'; extend: boolean }
  | { kind: 'edit' }
  /** A printable key starts editing with that character in place of the value. */
  | { kind: 'type'; text: string }
  /** Space on a Yes/No cell: tick or untick it. */
  | { kind: 'toggle' }
  | { kind: 'clear' }
  | { kind: 'collapse' }
  | { kind: 'commit'; drow: number; dcol: number }
  | { kind: 'cancel' }
  | null

/** A key while a cell is selected and no editor is open. */
export const selectedKeyAction = (event: GridKey, options: { toggles: boolean }): GridKeyAction => {
  const command = event.ctrlKey || event.metaKey
  const extend = Boolean(event.shiftKey)
  switch (event.key) {
    case 'ArrowUp': return { kind: 'move', drow: -1, dcol: 0, extend }
    case 'ArrowDown': return { kind: 'move', drow: 1, dcol: 0, extend }
    case 'ArrowLeft': return { kind: 'move', drow: 0, dcol: -1, extend }
    case 'ArrowRight': return { kind: 'move', drow: 0, dcol: 1, extend }
    case 'Tab': return { kind: 'move', drow: 0, dcol: event.shiftKey ? -1 : 1, extend: false }
    case 'Home': return { kind: 'home', extend }
    case 'End': return { kind: 'end', extend }
    case 'Enter': return options.toggles ? { kind: 'toggle' } : { kind: 'edit' }
    case 'F2': return options.toggles ? null : { kind: 'edit' }
    case 'Escape': return { kind: 'collapse' }
    case 'Delete':
    case 'Backspace': return { kind: 'clear' }
    case ' ':
      if (options.toggles) return { kind: 'toggle' }
      break
    default: break
  }
  if (command || event.altKey) return null
  if (event.key.length === 1 && !options.toggles) return { kind: 'type', text: event.key }
  return null
}

/**
 * A key inside an open editor. A field that holds several lines keeps Enter
 * for a new line when Shift is held; a list of choices keeps the arrows.
 */
export const editingKeyAction = (event: GridKey, options: { multiline?: boolean } = {}): GridKeyAction => {
  switch (event.key) {
    case 'Enter':
      if (options.multiline && event.shiftKey) return null
      return { kind: 'commit', drow: event.shiftKey ? -1 : 1, dcol: 0 }
    case 'Tab': return { kind: 'commit', drow: 0, dcol: event.shiftKey ? -1 : 1 }
    case 'Escape': return { kind: 'cancel' }
    default: return null
  }
}

const clamp = (value: number, max: number): number => Math.max(0, Math.min(max, value))

/** One step from `cell`, kept inside the grid. */
export const moveCell = (cell: GridCell, drow: number, dcol: number, bounds: GridBounds): GridCell => ({
  row: clamp(cell.row + drow, bounds.rows - 1),
  col: clamp(cell.col + dcol, bounds.cols - 1),
})

/** The top-left corner and the size of a block. */
export const rangeBox = (range: GridRange): { top: number; left: number; rows: number; cols: number } => {
  const top = Math.min(range.anchor.row, range.focus.row)
  const left = Math.min(range.anchor.col, range.focus.col)
  return {
    top, left,
    rows: Math.abs(range.anchor.row - range.focus.row) + 1,
    cols: Math.abs(range.anchor.col - range.focus.col) + 1,
  }
}

export const inRange = (range: GridRange | null, cell: GridCell): boolean => {
  if (!range) return false
  const box = rangeBox(range)
  return cell.row >= box.top && cell.row < box.top + box.rows && cell.col >= box.left && cell.col < box.left + box.cols
}

/** Where the selection goes after a key: a single cell moves; Shift stretches the block from its anchor. */
export const applyMove = (range: GridRange, action: GridKeyAction, bounds: GridBounds): GridRange => {
  if (!action) return range
  if (action.kind === 'move') {
    const focus = moveCell(action.extend ? range.focus : range.anchor, action.drow, action.dcol, bounds)
    return action.extend ? { anchor: range.anchor, focus } : { anchor: focus, focus }
  }
  if (action.kind === 'home' || action.kind === 'end') {
    const col = action.kind === 'home' ? 0 : Math.max(0, bounds.cols - 1)
    const focus = { row: (action.extend ? range.focus : range.anchor).row, col }
    return action.extend ? { anchor: range.anchor, focus } : { anchor: focus, focus }
  }
  if (action.kind === 'commit') {
    const focus = moveCell(range.anchor, action.drow, action.dcol, bounds)
    return { anchor: focus, focus }
  }
  if (action.kind === 'collapse') return { anchor: range.anchor, focus: range.anchor }
  return range
}
