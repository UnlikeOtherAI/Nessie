import { useState } from 'react'
import { View } from 'react-native'
import { NessieTextField } from '../../inputs/NessieTextField'
import { NessieSheetGrid, type NessieSheetValue } from '../../lists/NessieSheetGrid'
import { cellName, type NessieSheetCell, type NessieSheetRange } from '../../lists/sheetGeometry'
import type { NessieSheetEditor, NessieSheetHeading, NessieSheetRecords } from '../../lists/SheetRecords'
import { NessieText } from '../../theme/primitives'
import { radius, size } from '../../theme/tokens.generated'
import { sheetLabels } from './SheetExample'

const headings: readonly NessieSheetHeading[] = [
  { name: 'Client', icon: 'textBlock', mark: 'arrowUp' }, { name: 'Stage', icon: 'list' },
  { name: 'Quantity', icon: 'channel' }, { name: 'Paid', icon: 'squareCheck' }, { name: 'Email', icon: 'mail' },
]
const clients = ['Brightwater', 'Fernhill', 'Harbour & Company of Northgate', 'Northgate']
const stages = ['New', 'Won', 'Waiting for an answer']
const rows = 24
const look = { level: 'middle' } as const

const toggled = (items: readonly number[], item: number) =>
  items.includes(item) ? items.filter((other) => other !== item) : [...items, item]

/**
 * The sheet grid as a table of records: named columns with a menu each, rows to tick, totals under them and a
 * field over the cell that is being changed. One quantity was refused, and says so under its field.
 */
export function RecordsExample() {
  const [selection, select] = useState<NessieSheetRange>({ top: 3, left: 3, bottom: 3, right: 3 })
  const [edited, edit] = useState<NessieSheetCell | null>({ row: 3, column: 3 })
  const [text, setText] = useState('a dozen')
  const [typed, type] = useState<Record<string, string>>({})
  const [paid, setPaid] = useState<readonly number[]>([1, 4])
  const [ticked, tick] = useState<readonly number[]>([2])
  const [menu, setMenu] = useState('')
  const [widths, setWidths] = useState([{ start: 1, end: 1, size: 150 }])
  const open = (column: number) => setMenu(headings[column - 1]?.name ?? '')
  const value = (cell: NessieSheetCell): NessieSheetValue => {
    const { row, column } = cell
    if (column === 1) return { text: clients[row % clients.length] ?? '', look }
    if (column === 2) return { text: stages[row % stages.length] ?? '', kind: 'choice', look, isMarked: row === 5 }
    if (column === 3) return { text: typed[cellName(cell)] ?? String(((row * 7) % 24) + 1), kind: 'number', look }
    if (column === 4) return { text: paid.includes(row) ? 'Yes' : 'No', kind: 'check', isOn: paid.includes(row), look }
    return { text: 'orders@example.com', kind: 'link', look }
  }
  const records: NessieSheetRecords = {
    headings, labels: { tick: 'Tick row', tickAll: 'Tick every row', footing: 'Total' },
    footings: [{ name: 'Filled', text: '24' }, {}, { name: 'Sum', text: '1,284' }, {}, {}],
    ticks: ticked.length === 0 ? 'none' : ticked.length === rows ? 'all' : 'some',
    isTicked: (row) => ticked.includes(row),
    onHeading: open,
    onTick: (row) => {
      if (row !== null) tick(toggled(ticked, row))
      else tick(ticked.length > 0 ? [] : Array.from({ length: rows }, (_, index) => index + 1))
    },
    onFooting: open,
  }
  const isNumber = text !== '' && Number.isFinite(Number(text))
  const editor: NessieSheetEditor | undefined = edited ? {
    cell: edited, error: isNumber ? undefined : 'This column takes numbers.',
    content: <NessieTextField placeholder="Quantity" value={text} onChangeText={setText} hasError={!isNumber}
      onSubmitEditing={() => {
        if (!isNumber) return
        type({ ...typed, [cellName(edited)]: text })
        edit(null)
      }} />,
  } : undefined
  return (
    <>
      <View style={{ height: size.workflowHeight, borderRadius: radius.lg, overflow: 'hidden' }}>
        <NessieSheetGrid rows={{ count: rows, standard: size.touchTarget }}
          columns={{ count: headings.length, standard: 130, runs: widths, frozen: 1 }} labels={sheetLabels}
          selection={selection} value={value} records={records} editor={editor}
          onSelect={(range) => { select(range); edit(null) }}
          onEdit={(cell) => {
            if (cell.column === 4) setPaid(toggled(paid, cell.row))
            if (cell.column !== 3) return
            setText(value(cell).text)
            edit(cell)
          }}
          onResize={({ start, end }, width) => setWidths([
            ...widths.filter((run) => run.start < start || run.start > end), { start, end, size: width },
          ])} />
      </View>
      {menu ? <NessieText variant="captionStrong">{`The menu of ${menu}`}</NessieText> : null}
    </>
  )
}
