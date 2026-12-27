// Where the tiles of an arrange grid go: the same rules in the three halves, tested on their own.
// Tiles rise as far as they can, and a tile in the way of the one just moved is pushed down.

/** A tile's place and size in grid cells, with the sizes it may take. `title` is read out with its controls. */
export type NessieArrangeItem = {
  id: string
  title: string
  column: number
  row: number
  width: number
  height: number
  minWidth?: number
  maxWidth?: number
  minHeight?: number
  maxHeight?: number
}

export type NessieArrangeStep = 'up' | 'down' | 'left' | 'right'

const sharesColumns = (one: NessieArrangeItem, other: NessieArrangeItem) =>
  one.column < other.column + other.width && other.column < one.column + one.width

const overlaps = (one: NessieArrangeItem, other: NessieArrangeItem) =>
  sharesColumns(one, other) && one.row < other.row + other.height && other.row < one.row + one.height

/** The order a person reads the tiles in: row by row. */
export const arrangeOrder = (items: readonly NessieArrangeItem[]) =>
  [...items].sort((one, two) => one.row - two.row || one.column - two.column)

/** Closes gaps and ends overlaps. `first` wins its row against a tile that starts on the same one. */
export function arrangeSettled(items: readonly NessieArrangeItem[], first?: string): NessieArrangeItem[] {
  const rank = (item: NessieArrangeItem) => (item.id === first ? 0 : 1)
  const order = [...items].sort(
    (one, two) => one.row - two.row || rank(one) - rank(two) || one.column - two.column,
  )
  const placed: NessieArrangeItem[] = []
  for (const start of order) {
    let item = start
    while (placed.some((other) => overlaps(item, other))) item = { ...item, row: item.row + 1 }
    while (item.row > 0) {
      const higher = { ...item, row: item.row - 1 }
      if (placed.some((other) => overlaps(higher, other))) break
      item = higher
    }
    placed.push(item)
  }
  return items.map((item) => placed.find((other) => other.id === item.id) ?? item)
}

const replacing = (items: readonly NessieArrangeItem[], next: NessieArrangeItem) =>
  items.map((item) => (item.id === next.id ? next : item))

/** One step: past the tile above or below it, or one column across. */
export function arrangeStepped(
  items: NessieArrangeItem[],
  id: string,
  step: NessieArrangeStep,
  columns: number,
): NessieArrangeItem[] {
  const item = items.find((each) => each.id === id)
  if (!item) return items
  const others = items.filter((other) => other.id !== id && sharesColumns(item, other))
  if (step === 'up') {
    const above = others.filter((other) => other.row < item.row).sort((one, two) => two.row - one.row)[0]
    return above ? arrangeSettled(replacing(items, { ...item, row: above.row }), id) : items
  }
  if (step === 'down') {
    const below = others.filter((other) => other.row > item.row).sort((one, two) => one.row - two.row)[0]
    return below ? arrangeSettled(replacing(items, { ...below, row: item.row }), below.id) : items
  }
  const by = step === 'left' ? -1 : 1
  const column = Math.min(Math.max(item.column + by, 0), Math.max(columns - item.width, 0))
  return column === item.column ? items : arrangeSettled(replacing(items, { ...item, column }), id)
}

/**
 * A tile let go at a cell: above a tile whose upper half it is over, below one whose lower half it is.
 * The others count where they stand once it has left, so carrying it past one is enough to trade places.
 */
export function arrangeDropped(
  items: NessieArrangeItem[],
  id: string,
  column: number,
  row: number,
  columns: number,
): NessieArrangeItem[] {
  const item = items.find((each) => each.id === id)
  if (!item) return items
  const placed = { ...item, column: Math.min(Math.max(column, 0), Math.max(columns - item.width, 0)) }
  const others = arrangeSettled(items.filter((each) => each.id !== id))
  let target = Math.max(row, 0)
  for (const other of others) {
    if (!sharesColumns(placed, other)) continue
    if (target < other.row || target >= other.row + other.height) continue
    target = target * 2 <= other.row * 2 + other.height ? other.row : other.row + other.height
  }
  const left = new Map(others.map((other) => [other.id, other]))
  return arrangeSettled(items.map((each) => left.get(each.id) ?? { ...placed, row: target }), id)
}

/** A new size, held to the tile's limits; a tile at the right edge grows to the left. */
export function arrangeResized(
  items: NessieArrangeItem[],
  id: string,
  width: number,
  height: number,
  columns: number,
): NessieArrangeItem[] {
  const item = items.find((each) => each.id === id)
  if (!item) return items
  const wide = Math.min(Math.max(width, Math.min(item.minWidth ?? 1, columns)), item.maxWidth ?? columns, columns)
  const next = {
    ...item,
    width: wide,
    height: Math.min(Math.max(height, item.minHeight ?? 1), item.maxHeight ?? 40),
    column: Math.min(item.column, columns - wide),
  }
  return arrangeSettled(replacing(items, next), id)
}
