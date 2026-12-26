import { useState } from 'react'
import { NessieWorkflowCanvas } from '../../screens/NessieWorkflowCanvas'
import { RecordsExample } from '../examples/RecordsExample'
import { FormulaLineExample, SheetExample } from '../examples/SheetExample'
import { workflowLabels } from '../examples/WorkflowExample'
import { DiagramSpecimens } from '../examples/DiagramSpecimens'
import { NessieCalendarGrid } from '../../lists/NessieCalendarGrid'
import { NessieDayGrid } from '../../lists/NessieDayGrid'
import { NessieSeriesChart } from '../../charts/NessieSeriesChart'
import { NessieSparkline } from '../../charts/NessieSparkline'
import { NessieGauge } from '../../charts/NessieGauge'
import { NessieText } from '../../theme/primitives'
import { Specimen, noop } from '../furniture'
import {
  calendarLanes,
  calendarTicks,
  monthDays,
  trendCategories,
  trendSeries,
  trendValues,
  weekLanes,
  weekTicks,
  weekdays,
} from '../examples/calendarAndTrendData'
import { ArrangeGridSpecimen, BarRowsSpecimen, DonutChartSpecimen, ScatterChartSpecimen } from './ChartSpecimens'

export function ChartsPage() {
  const [event, setEvent] = useState('')
  const [day, setDay] = useState(11)
  return (
    <>
      <Specimen name="NessieSheetGrid" note="A spreadsheet of ten thousand rows. Only what is on the screen is drawn.">
        <SheetExample />
      </Specimen>
      <Specimen name="NessieSheetGrid"
        note="With records: named columns, ticks, totals and a field over the cell being changed.">
        <RecordsExample />
      </Specimen>
      <Specimen name="NessieFormulaLine" note="The cell and what is in it: to edit, refused, and only to read.">
        <FormulaLineExample />
      </Specimen>
      <Specimen name="NessieWorkflowCanvas" note="Read a workflow without moving steps.">
        <NessieWorkflowCanvas
          nodes={[{ id: 'run', position: { x: 0, y: 0 }, title: 'Check deliveries', output: false }]}
          links={[]} labels={workflowLabels} onSelect={noop} onLink={noop}
        />
      </Specimen>
      <DiagramSpecimens />
      <Specimen name="NessieCalendarGrid" note="Shared hours, selectable overlapping events and availability.">
        <NessieCalendarGrid ticks={calendarTicks} lanes={calendarLanes(setEvent)} />
        {event ? <NessieText accessibilityLiveRegion="polite">{event}</NessieText> : null}
      </Specimen>
      <Specimen name="NessieCalendarGrid" note="Blocks with a title name themselves where there is room.">
        <NessieCalendarGrid ticks={weekTicks} lanes={weekLanes(setEvent)} />
      </Specimen>
      <Specimen name="NessieDayGrid" note="A month to look over. Days wide enough name what is on them.">
        <NessieDayGrid weekdays={weekdays} days={monthDays} selection={day} onSelect={setDay} />
      </Specimen>
      <Specimen name="NessieDayGrid" note="One week, to choose the day shown under it.">
        <NessieDayGrid weekdays={weekdays} days={monthDays.slice(7, 14)} selection={day - 7}
          onSelect={(index) => setDay(index + 7)} />
      </Specimen>
      <Specimen name="NessieSeriesChart" note="Lines, areas or columns on one shared scale. Press to read a place.">
        <NessieSeriesChart label="Closed tickets" categories={trendCategories} series={trendSeries} />
      </Specimen>
      <Specimen name="NessieSparkline" note="The run of one number, without axes.">
        <NessieSparkline label={`Closed tickets, ${trendValues.join(', ')}`} values={trendValues} />
      </Specimen>
      <Specimen name="NessieDonutChart" note="Parts of a whole, each named with its value.">
        <DonutChartSpecimen />
      </Specimen>
      <Specimen name="NessieGauge" note="The share of a target reached.">
        <NessieGauge label="Tickets closed" ratio={0.68} value="68" caption="Target 100" />
      </Specimen>
      <Specimen name="NessieScatterChart" note="Points on two numeric axes.">
        <ScatterChartSpecimen />
      </Specimen>
      <Specimen name="NessieBarRows" note="Horizontal bars with every value written out.">
        <BarRowsSpecimen />
      </Specimen>
      <Specimen name="NessieArrangeGrid" note="Tiles a person moves and resizes, by dragging or from a menu.">
        <ArrangeGridSpecimen />
      </Specimen>
    </>
  )
}
