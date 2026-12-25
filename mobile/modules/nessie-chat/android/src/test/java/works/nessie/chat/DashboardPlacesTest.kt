package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Test

class DashboardPlacesTest {
    @Test fun newWidgetsGoUnderWhatALayoutHas() {
        val held = listOf(DashboardRect("a", 0, 0, 6, 4), DashboardRect("gone", 6, 0, 6, 9))
        assertEquals(
            listOf(
                DashboardRect("a", 0, 0, 6, 4), DashboardRect("b", 0, 4, 6, 6),
                DashboardRect("c", 6, 4, 6, 6), DashboardRect("d", 0, 10, 6, 6),
            ),
            dashboardCompleted(held, listOf("a", "b", "c", "d"), columns = 12, width = 6),
        )
        assertEquals(
            listOf(0, 6), dashboardCompleted(emptyList(), listOf("a", "b"), columns = 4, width = 4).map { it.y },
        )
    }

    @Test fun eachKindHasItsOwnLimits() {
        assertEquals(DashboardSizeLimit(4, 5, 8, 16), dashboardSizeLimit("donut"))
        assertEquals(6, dashboardSizeLimit("status").maxHeight)
    }
}
