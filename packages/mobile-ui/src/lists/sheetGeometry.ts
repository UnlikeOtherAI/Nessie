/** One cell of a sheet. Rows and columns count from 1, as their headings do. */
export type NessieSheetCell = { row: number; column: number }
/** A block of cells, both ends part of it. */
export type NessieSheetRange = { top: number; left: number; bottom: number; right: number }
/** Neighbouring rows or columns of one size. A size of 0 hides them. */
export type NessieSheetRun = { start: number; end: number; size: number }
/** The sizes of the rows or the columns: only what differs from `standard` is listed. `frozen` ones stay. */
export type NessieSheetAxis = { count: number; standard: number; runs?: readonly NessieSheetRun[]; frozen?: number }

/** The letters of a column: `A`, `Z`, `AA`, `XFD`. */
export function columnName(column: number): string {
  let letters = ''
  for (let rest = Math.max(1, column); rest > 0;) {
    const digit = (rest - 1) % 26
    letters = String.fromCharCode(65 + digit) + letters
    rest = (rest - 1 - digit) / 26
  }
  return letters
}

export const cellName = (cell: NessieSheetCell) => columnName(cell.column) + cell.row

export function rangeName(range: NessieSheetRange): string {
  const first = cellName({ row: range.top, column: range.left })
  const last = cellName({ row: range.bottom, column: range.right })
  return first === last ? first : `${first}:${last}`
}

export function rangeOf(a: NessieSheetCell, b: NessieSheetCell = a): NessieSheetRange {
  return {
    top: Math.min(a.row, b.row), left: Math.min(a.column, b.column),
    bottom: Math.max(a.row, b.row), right: Math.max(a.column, b.column),
  }
}

export const inRange = (range: NessieSheetRange, cell: NessieSheetCell) =>
  cell.row >= range.top && cell.row <= range.bottom && cell.column >= range.left && cell.column <= range.right

const sorted = (axis: NessieSheetAxis) => [...(axis.runs ?? [])].sort((a, b) => a.start - b.start)

/** The distance from the first one to this one's leading edge. */
export function offsetOf(axis: NessieSheetAxis, index: number): number {
  let offset = (index - 1) * axis.standard
  for (const run of axis.runs ?? []) {
    const covered = Math.min(index, run.end + 1) - run.start
    if (covered > 0) offset += covered * (run.size - axis.standard)
  }
  return offset
}

export const sizeOf = (axis: NessieSheetAxis, index: number) =>
  axis.runs?.find((run) => index >= run.start && index <= run.end)?.size ?? axis.standard

/** The one a distance falls on. Hidden ones have no width, so none is ever returned from the middle. */
export function indexAt(axis: NessieSheetAxis, distance: number): number {
  let next = 1
  let edge = 0
  for (const run of sorted(axis)) {
    const start = edge + (run.start - next) * axis.standard
    if (distance < start) break
    const whole = (run.end - run.start + 1) * run.size
    if (distance < start + whole) return Math.min(axis.count, run.start + Math.floor((distance - start) / run.size))
    edge = start + whole
    next = run.end + 1
  }
  return Math.min(axis.count, next + Math.max(0, Math.floor((distance - edge) / axis.standard)))
}

/** The indices to draw between two distances, without the hidden ones. */
export function shownBetween(axis: NessieSheetAxis, from: number, to: number): number[] {
  if (to <= from) return []
  const shown: number[] = []
  for (let index = indexAt(axis, from); index <= axis.count && offsetOf(axis, index) < to; index++) {
    if (sizeOf(axis, index) > 0) shown.push(index)
  }
  return shown
}
