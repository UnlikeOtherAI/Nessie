package works.nessie.ui

import org.junit.Assert.assertEquals
import org.junit.Test

class DayMarksTest {
    @Test
    fun showsThreeAndSaysHowManyMore() {
        val marks = listOf("One", "Two", "Three", "Four", "Five").map { NessieDayMark(it) }
        assertEquals(marks.take(3) to 2, shownDayMarks(marks))
        assertEquals(0, shownDayMarks(marks.take(3)).second)
        assertEquals(emptyList<NessieDayMark>() to 0, shownDayMarks(emptyList()))
    }
}
