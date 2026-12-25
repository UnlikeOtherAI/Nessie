import { useState } from 'react'
import { NessieArrangeGrid } from '../../charts/NessieArrangeGrid'
import type { NessieArrangeLabels } from '../../charts/NessieArrangeGrid'
import type { NessieArrangeItem } from '../../charts/arrange'
import { NessieBarRows } from '../../charts/NessieBarRows'
import { NessieDonutChart } from '../../charts/NessieDonutChart'
import { NessieScatterChart } from '../../charts/NessieScatterChart'
import { NessieButton } from '../../actions/NessieButton'
import { NessieCard, NessieCardHeader } from '../../containers/NessieCard'
import { noop } from '../furniture'

export function DonutChartSpecimen() {
  return (
    <NessieDonutChart
      label="Tickets by state" total="24" totalCaption="Total"
      slices={[
        { label: 'Done', value: 14, text: '14 · 58%', tone: { series: 0 } },
        { label: 'In progress', value: 7, text: '7 · 29%', tone: { series: 1 } },
        { label: 'Blocked', value: 3, text: '3 · 13%', tone: { series: 2 } },
      ]}
    />
  )
}

export function ScatterChartSpecimen() {
  return (
    <NessieScatterChart
      label="Effort and value" acrossTitle="Effort" upwardTitle="Value"
      points={[
        { label: 'Import', across: 2, upward: 8 },
        { label: 'Search', across: 5, upward: 9 },
        { label: 'Export', across: 3, upward: 4 },
        { label: 'Audit', across: 8, upward: 6 },
      ]}
    />
  )
}

export function BarRowsSpecimen() {
  return (
    <NessieBarRows
      categories={['North', 'South', 'West']}
      series={[
        { label: 'This month', tone: { series: 0 }, values: [12, 8, -3] },
        { label: 'Last month', tone: { series: 1 }, values: [9, 11, 4] },
      ]}
    />
  )
}

const words: NessieArrangeLabels = {
  move: 'Move', resize: 'Resize', moveUp: 'Move up', moveDown: 'Move down', moveLeft: 'Move left',
  moveRight: 'Move right', wider: 'Wider', narrower: 'Narrower', taller: 'Taller', shorter: 'Shorter',
}

export function ArrangeGridSpecimen() {
  const [editing, setEditing] = useState(false)
  const [items, setItems] = useState<NessieArrangeItem[]>([
    { id: 'open', title: 'Open tickets', column: 0, row: 0, width: 2, height: 4 },
    { id: 'closed', title: 'Closed tickets', column: 2, row: 0, width: 2, height: 4 },
  ])
  return (
    <>
      <NessieButton title={editing ? 'Done' : 'Arrange'} variant="secondary" onPress={() => setEditing(!editing)} />
      <NessieArrangeGrid
        layouts={[{ minWidth: 0, columns: 4, items }]} isEditing={editing} labels={words}
        actions={() => [{ title: 'Remove', icon: 'trash', destructive: true, onPress: noop }]}
        onChange={(_, next) => setItems(next)}
      >
        {(id) => (
          <NessieCard>
            <NessieCardHeader title={items.find((item) => item.id === id)?.title ?? id} />
          </NessieCard>
        )}
      </NessieArrangeGrid>
    </>
  )
}
