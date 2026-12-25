import { useState } from 'react'
import { View } from 'react-native'
import { NessieFormulaLine } from '../../lists/NessieFormulaLine'
import { NessieSheetGrid, type NessieSheetLabels, type NessieSheetValue } from '../../lists/NessieSheetGrid'
import { cellName, rangeName, type NessieSheetCell, type NessieSheetRange } from '../../lists/sheetGeometry'
import { radius, size } from '../../theme/tokens.generated'
import { noop } from '../furniture'

export const sheetLabels: NessieSheetLabels = {
  empty: 'Empty', row: 'Row', column: 'Column', all: 'Select everything', formula: 'Formula',
  content: 'Content of the cell', confirm: 'Confirm', cancel: 'Cancel',
  extendUp: 'Shrink selection by a row', extendDown: 'Extend selection down',
  extendLeft: 'Shrink selection by a column', extendRight: 'Extend selection right',
}
const headings = ['Client', 'Quantity', 'Price', 'Total', 'Paid']
const clients = ['Brightwater', 'Northgate', 'Harbour & Co', 'Fernhill']
const anna = {
  id: 'anna', name: 'Anna', color: '#cc3380', range: { top: 7, left: 2, bottom: 7, right: 2 }, draft: '12',
}

function sheetValue({ row, column }: NessieSheetCell): NessieSheetValue | undefined {
  if (column > headings.length) return undefined
  if (row === 1) {
    return { text: headings[column - 1] ?? '', look: { bold: true, fill: '#dbedfc', ink: '#0b172a',
      bottom: { style: 'medium' } } }
  }
  const quantity = ((row * 7) % 24) + 1
  if (column === 1) return { text: clients[row % clients.length] ?? '' }
  if (column === 2) return { text: String(quantity), kind: 'number' }
  if (column === 3) return { text: '£12.50', kind: 'number' }
  if (column === 4) {
    const text = `£${(quantity * 12.5).toFixed(2)}`
    return { text, kind: 'number', formula: `=B${row}*C${row}`, look: { bold: true } }
  }
  return { text: row % 3 === 0 ? 'TRUE' : 'FALSE', kind: 'boolean' }
}

/** Ten thousand rows of made-up orders. The heading row stays in place, and Anna is in the sheet too. */
export function SheetExample() {
  const [selection, select] = useState<NessieSheetRange>({ top: 3, left: 2, bottom: 5, right: 3 })
  const [typed, type] = useState<Record<string, string>>({})
  const [draft, setDraft] = useState('')
  const [isEditing, setEditing] = useState(false)
  const [widths, setWidths] = useState([{ start: 1, end: 1, size: 132 }])
  const first = { row: selection.top, column: selection.left }
  const value = (cell: NessieSheetCell): NessieSheetValue | undefined => {
    const text = typed[cellName(cell)]
    if (text === undefined) return sheetValue(cell)
    return { text, kind: text !== '' && Number.isFinite(Number(text)) ? 'number' : 'text', isPending: true }
  }
  return (
    <View style={{ borderRadius: radius.lg, overflow: 'hidden' }}>
      <NessieFormulaLine cell={rangeName(selection)} value={draft} onChangeText={setDraft} isEditing={isEditing}
        onEditingChange={setEditing} labels={sheetLabels}
        onConfirm={() => { type({ ...typed, [cellName(first)]: draft }); setEditing(false) }}
        onCancel={() => { setDraft(value(first)?.text ?? ''); setEditing(false) }} />
      <View style={{ height: size.workflowHeight }}>
        <NessieSheetGrid rows={{ count: 10_000, standard: 28, frozen: 1 }}
          columns={{ count: 40, standard: 92, runs: widths }} labels={sheetLabels} selection={selection}
          people={[anna]} value={value}
          onSelect={(range) => {
            select(range)
            setDraft(value({ row: range.top, column: range.left })?.text ?? '')
            setEditing(false)
          }}
          onEdit={() => setEditing(true)}
          onResize={({ start, end }, width) => setWidths([
            ...widths.filter((run) => run.start < start || run.start > end), { start, end, size: width },
          ])} />
      </View>
    </View>
  )
}

/** The formula line at rest, after a refusal, and for someone who may only read. */
export function FormulaLineExample() {
  const [first, setFirst] = useState('=SUM(B2:B40)')
  const [second, setSecond] = useState('=SUM(B2:B')
  const [isEditing, setEditing] = useState(false)
  const rest = { labels: sheetLabels, onConfirm: noop, onCancel: noop, onEditingChange: noop, isEditing: false }
  return (
    <>
      <NessieFormulaLine {...rest} cell="D41" value={first} onChangeText={setFirst} isEditing={isEditing}
        onEditingChange={setEditing} onConfirm={() => setEditing(false)} onCancel={() => setEditing(false)} />
      <NessieFormulaLine {...rest} cell="E3" value={second} onChangeText={setSecond}
        error="This formula is not complete." />
      <NessieFormulaLine {...rest} cell="A1" value="Only to read" onChangeText={noop} canEdit={false} />
    </>
  )
}
