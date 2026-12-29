package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class TicketLifecycleTest {
    @Test fun stoppedTicketsReturnToTheirPermittedStatus() {
        assertEquals("in_progress", TicketBoardModel.restoreStatus("failed"))
        assertEquals("inbox", TicketBoardModel.restoreStatus("cancelled"))
        for (status in listOf("inbox", "assigned", "in_progress", "review", "awaiting_approval", "done")) {
            assertNull(TicketBoardModel.restoreStatus(status))
        }
    }
}
