package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TicketLabelsTest {
    @Test fun aMirrorKeepsLocalChoicesAndProtectsOnlySourceOwnedLabels() {
        for (held in listOf(true, false)) {
            assertFalse(ticketLabelLocked("A", true, false, "", held))
            assertTrue(ticketLabelLocked("A", true, true, "A", held))
            assertTrue(ticketLabelLocked("A", true, true, "", held))
            assertFalse(ticketLabelLocked("A", false, true, "A", held))
            assertFalse(ticketLabelLocked("", false, true, "B", held))
        }
        for (readOnly in listOf(true, false)) {
            assertTrue(ticketLabelLocked("A", readOnly, true, "B", false))
            assertFalse(ticketLabelLocked("A", readOnly, true, "B", true))
        }
    }

    @Test fun firstLabelIsReachableWithoutChangingEmptyCustomFields() {
        val empty = TicketOptionSearch("  ", emptyList(), canCreate = true)
        assertTrue(empty.showSearch)
        assertFalse(empty.offerCreate)
        val first = TicketOptionSearch("  Release  ", emptyList(), canCreate = true)
        assertTrue(first.offerCreate)
        assertEquals("Release", first.needle)
        assertFalse(TicketOptionSearch("", emptyList(), canCreate = false).showSearch)
    }

    @Test fun aSavedLabelMatchesPrefixesAndSubstringsWithoutOfferingAnExactDuplicate() {
        val names = listOf("Release candidate")
        for (text in listOf("Release", "CANDIDATE", " release Candidate ")) {
            val search = TicketOptionSearch(text, names, canCreate = true)
            assertTrue(search.matches(names.single()))
            assertEquals(text.trim().length < names.single().length, search.offerCreate)
        }
        assertFalse(TicketOptionSearch("Other", names, canCreate = false).offerCreate)
    }
}
