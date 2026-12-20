package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Test

class MailRefinementsTest {
    @Test fun filtersPreservePhrasesAndComposeWithSearchAndFolder() {
        val input = mapOf("from" to "Ada Lovelace", "to" to "Marketing team",
            "subject" to " Budget review ", "since" to "2026-02-01", "query" to "is:unread Q1", "folder" to "all")
        assertEquals(mapOf("from" to "Ada Lovelace", "to" to "Marketing team", "subject" to "Budget review",
            "since" to "2026-02-01", "query" to "Q1", "filter" to "unread"), mailSearchArgs(input, "all"))
        assertEquals("alex", mailSearchArgs(mapOf("query" to "from:alex"), "all")["from"])
    }

    @Test fun threadHistoryFollowsTheFlagAndMessageCount() {
        assertEquals(listOf("(3)", "r", "f"), mailThreadStatus(3, false, true, true, "r", "f"))
        assertEquals(listOf("(2)"), mailThreadStatus(2, true, true, true, "r", "f"))
        assertEquals(emptyList<String>(), mailThreadStatus(1, false, false, false, "r", "f"))
    }
}
