package works.nessie.chat

import org.junit.Assert.*
import org.junit.Test

class ConversationDevicesTest {
    @Test fun everyRequestedOperationRequiresACompleteComputerOffer() {
        for (operation in computerOperations) {
            assertTrue(eligibleComputer(operation.keys, "candidate", operation.keys))
            assertFalse(eligibleComputer(operation.keys, "", operation.keys))
            assertFalse(eligibleComputer(operation.keys, "candidate", operation.keys.dropLast(1)))
        }
    }

    @Test fun onlyRunningOrLaunchableDevicesCanBeSelected() {
        assertTrue(browserAvailable("ready"))
        assertTrue(browserAvailable("standby"))
        for (status in listOf("paused", "signed_out", "offline", "unknown")) assertFalse(browserAvailable(status))
    }
}
