package works.nessie.ui

import org.junit.Assert.assertEquals
import org.junit.Test

class ChartLayoutTest {
    @Test
    fun ticksAreRoundAndKeepZeroInRange() {
        assertEquals(listOf(0.0, 2.0, 4.0, 6.0), chartTicks(listOf(6.0)))
        assertEquals(listOf(-2.0, 0.0, 2.0, 4.0, 6.0), chartTicks(listOf(-2.0, 6.0)))
        assertEquals(listOf(0.0, 0.25, 0.5, 0.75, 1.0), chartTicks(emptyList()))
        assertEquals(0.75, chartPosition(0.0, -2.0, 6.0), 0.0)
    }

    @Test
    fun stacksSeriesAndKeepsGaps() {
        val layers = chartLayers(listOf(listOf(1.0, null, 3.0), listOf(2.0, 2.0, null)), 3, stacked = true)
        assertEquals(listOf(1.0, 0.0, 3.0), layers[1].base)
        assertEquals(listOf(3.0, 2.0, null), layers[1].top)
        assertEquals(listOf(listOf(0), listOf(2)), chartRuns(layers[0].top))
    }

    @Test
    fun namesEndsAndPlacesBetween() {
        assertEquals(listOf(0, 1, 2), chartLabelSlots(3, 4))
        assertEquals(listOf(0, 3, 6, 9), chartLabelSlots(10, 4))
        assertEquals(1, chartNearest(0.6, listOf(0.0, 0.5, 1.0)))
    }

    @Test
    fun aNameStandsUnderItsPlaceOrNowhere() {
        val wide = List(4) { 30.0 }
        val apart = chartNameStarts(listOf(4.0, 60.0, 200.0, 296.0), wide, 300.0, 8.0)
        assertEquals(listOf(0.0, 45.0, 185.0, 270.0), apart)
        val crowded = chartNameStarts(listOf(4.0, 20.0, 250.0, 296.0), wide, 300.0, 8.0)
        assertEquals(listOf(0.0, null, null, 270.0), crowded)
        assertEquals(listOf(35.0), chartNameStarts(listOf(50.0), listOf(30.0), 100.0, 8.0))
        assertEquals(emptyList<Double?>(), chartNameStarts(emptyList(), emptyList(), 100.0, 8.0))
    }

    @Test
    fun barsRunFromZeroAndSectorsFillTheRing() {
        assertEquals(0.0 to 0.25, chartBar(0.0, -2.0, -2.0, 6.0))
        assertEquals(listOf(90.0, 0.0, 270.0), chartSectors(listOf(1.0, -1.0, 3.0)).map { it.second })
    }

    @Test
    fun arrangeRulesPushAndSettle() {
        val items = listOf(
            NessieArrangeItem("one", "One", column = 0, row = 0, width = 4, height = 6),
            NessieArrangeItem("two", "Two", column = 0, row = 6, width = 4, height = 6),
        )
        val raised = arrangeStepped(items, "two", NessieArrangeStep.Up, 4)
        assertEquals(listOf(6, 0), raised.map { it.row })
        assertEquals(listOf(0, 6), arrangeStepped(raised, "two", NessieArrangeStep.Down, 4).map { it.row })
        assertEquals(listOf(6, 0), arrangeDropped(items, "one", 0, 10, 4).map { it.row })
        val three = items + NessieArrangeItem("three", "Three", column = 0, row = 12, width = 4, height = 6)
        assertEquals(listOf(6, 0, 12), arrangeDropped(three, "one", 0, 8, 4).map { it.row })
        assertEquals(three, arrangeDropped(three, "one", 0, 2, 4))
        assertEquals(listOf(0, 8), arrangeResized(items, "one", 9, 8, 4).map { it.row })
    }
}
