package works.nessie.chat

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidSessionStartTest {
    @Test fun refreshMayOmitTheSlotButCannotChangeAccounts() {
        val requested = "0011223344556677"
        assertTrue(AndroidSessionStart.matchesSlot(requested, false, null))
        assertTrue(AndroidSessionStart.matchesSlot(requested, true, requested))
        assertTrue(AndroidSessionStart.matchesSlot("", true, null))
        assertTrue(AndroidSessionStart.matchesSlot("", false, null))
        assertFalse(AndroidSessionStart.matchesSlot(requested, true, null))
        assertFalse(AndroidSessionStart.matchesSlot("", true, requested))
        assertFalse(AndroidSessionStart.matchesSlot(requested, true, "ffeeddccbbaa9988"))
        assertFalse(AndroidSessionStart.matchesSlot(requested, true, 123))
    }
}
