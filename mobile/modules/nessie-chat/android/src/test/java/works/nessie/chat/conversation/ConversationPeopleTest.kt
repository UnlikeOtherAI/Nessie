package works.nessie.chat

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ConversationPeopleTest {
    @Test fun anUnverifiedRosterCannotOfferMembersForAdditionOrRemoval() {
        val cached = Read(value = listOf("Alex"))
        assertFalse(cached.rosterReady)
        assertFalse(cached.copy(loading = false, failed = true).rosterReady)
        assertFalse(Read<List<String>>(loading = false, failed = true, accessLost = true).rosterReady)
        assertTrue(cached.copy(loading = false).rosterReady)
        assertTrue(Read(value = emptyList<String>(), loading = false).rosterReady)
    }
}
