package works.nessie.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SheetGeometryTest {
    @Test
    fun columnNamesGoOnAfterZAndZZ() {
        val names = listOf(1, 26, 27, 52, 702, 703, 16384).map(NessieSheetCell::columnName)
        assertEquals(listOf("A", "Z", "AA", "AZ", "ZZ", "AAA", "XFD"), names)
        assertEquals("B4:C9", NessieSheetRange(9, 3, 4, 2).name)
        assertEquals("B4", NessieSheetRange(NessieSheetCell(4, 2)).name)
    }

    @Test
    fun anAxisAddsUpDifferentAndHiddenSizes() {
        val axis = NessieSheetAxis(10_000, 20.0, listOf(NessieSheetRun(5, 6, 0.0), NessieSheetRun(3, 3, 50.0)))
        assertEquals(listOf(0.0, 40.0, 90.0, 110.0, 110.0, 130.0), listOf(1, 3, 4, 5, 7, 8).map(axis::offsetOf))
        assertEquals(9_997 * 20 + 50.0, axis.length, 0.0)
        val places = listOf(0.0, 39.0, 40.0, 89.0, 90.0, 110.0, 129.0, 130.0)
        assertEquals(listOf(1, 2, 3, 3, 4, 7, 7, 8), places.map(axis::indexAt))
        assertEquals(10_000, axis.indexAt(axis.length + 500))
        assertEquals(0.0, axis.sizeOf(5), 0.0)
        assertEquals(7, axis.step(4, 1))
        assertEquals(4, axis.step(7, -1))
        assertEquals(1, axis.step(1, -1))
    }

    @Test
    fun resizingReplacesOnlyWhatItCovers() {
        val axis = NessieSheetAxis(20, 10.0, listOf(NessieSheetRun(2, 6, 30.0))).resized(3..4, 50.0)
        assertEquals(
            listOf(NessieSheetRun(2, 2, 30.0), NessieSheetRun(3, 4, 50.0), NessieSheetRun(5, 6, 30.0)), axis.runs,
        )
    }

    private fun sheet(frozen: Int = 0, x: Double = 0.0, y: Double = 0.0) = SheetViewport(
        rows = NessieSheetAxis(10_000, 20.0, frozen = frozen),
        columns = NessieSheetAxis(20, 100.0, frozen = frozen),
        width = 340.0, height = 230.0, rowHead = 40.0, columnHead = 30.0, scroll = SheetPoint(x, y),
    )

    @Test
    fun onlyWhatIsOnTheScreenIsDrawn() {
        val view = sheet(x = 150.0, y = 100_010.0)
        assertEquals(1, view.panes.size)
        assertEquals(listOf(NessieSheetRange(5001, 2, 5011, 5)), view.shown)
    }

    @Test
    fun frozenRowsAndColumnsStayWhileTheRestMoves() {
        val view = sheet(frozen = 1, x = 100.0, y = 200.0)
        assertEquals(4, view.panes.size)
        assertEquals(SheetHit.Cell(NessieSheetCell(1, 1)), view.hit(SheetPoint(45.0, 35.0)))
        assertEquals(SheetHit.Cell(NessieSheetCell(12, 3)), view.hit(SheetPoint(145.0, 55.0)))
        assertEquals(SheetHit.Column(3), view.hit(SheetPoint(145.0, 5.0)))
        assertEquals(SheetHit.Row(12), view.hit(SheetPoint(5.0, 55.0)))
        assertEquals(SheetHit.Corner, view.hit(SheetPoint(5.0, 5.0)))
    }

    @Test
    fun frozenColumnsWiderThanTheScreenLeaveRoomToScroll() {
        assertEquals(2, sheet(frozen = 9).frozenColumns)
        assertEquals(6, sheet(frozen = 9).frozenRows)
    }

    @Test
    fun revealingMovesAsLittleAsPossible() {
        val view = sheet(frozen = 1, x = 100.0, y = 200.0)
        assertEquals(SheetPoint(100.0, 200.0), view.revealing(NessieSheetCell(13, 3)).scroll)
        assertEquals(SheetPoint(0.0, 60.0), view.revealing(NessieSheetCell(5, 2)).scroll)
        assertEquals(SheetPoint(200.0, 400.0), view.revealing(NessieSheetCell(30, 5)).scroll)
        assertEquals(SheetPoint(100.0, 200.0), view.revealing(NessieSheetCell(1, 3)).scroll)
    }

    @Test
    fun handlesSitOnTheCornersAndLeaveWithThem() {
        val range = NessieSheetRange(2, 1, 3, 2)
        assertEquals(SheetPoint(40.0, 50.0) to SheetPoint(240.0, 90.0), sheet().handles(range))
        assertEquals(null to null, sheet(y = 500.0).handles(range))
        assertEquals(null to null, sheet().handles(NessieSheetRange(1, 2, 10_000, 2)))
        assertEquals(240.0, sheet().edgeOf(2) ?: 0.0, 0.0)
        assertNull(sheet(x = 300.0).edgeOf(2))
    }

    @Test
    fun aLineOfTotalsTakesItsRoomFromTheRows() {
        val view = sheet(frozen = 1).copy(footing = 30.0)
        assertEquals(9, view.shown.first().bottom)
        assertEquals(SheetHit.Footing(2), view.hit(SheetPoint(145.0, 205.0)))
        assertEquals(SheetHit.Footing(0), view.hit(SheetPoint(5.0, 205.0)))
        assertEquals(SheetHit.Cell(NessieSheetCell(9, 2)), view.hit(SheetPoint(145.0, 195.0)))
        assertEquals(9, view.nearest(SheetPoint(145.0, 229.0)).row)
        assertEquals(10_000 * 20 + 30.0 + 30.0 - 230.0, view.furthest.y, 0.0)
    }

    @Test
    fun aColumnIsHeldByItsNearestEdge() {
        val view = sheet(frozen = 1, x = 50.0)
        assertEquals(1, view.columnWithEdgeAt(145.0, 22.0))
        assertEquals(2, view.columnWithEdgeAt(185.0, 22.0))
        assertNull(view.columnWithEdgeAt(240.0, 22.0))
    }

    @Test
    fun aFieldStaysInsideTheSheetAndGrowsAwayFromItsEnd() {
        val clip = SheetBox(40.0, 30.0, 300.0, 200.0)
        val high = SheetPlace(SheetBox(280.0, 50.0, 60.0, 44.0), clip)
        assertEquals(SheetBox(120.0, 50.0, 220.0, 44.0), high.field(220.0))
        assertEquals(false, high.growsUp)
        val low = SheetPlace(SheetBox(40.0, 180.0, 260.0, 44.0), clip)
        assertEquals(low.frame, low.field(220.0))
        assertEquals(true, low.growsUp)
    }
}
