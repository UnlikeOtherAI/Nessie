package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Test

class OutboxRecoveryTest {
    private val before = mapOf("body" to "First")
    private val sent = mapOf("body" to "Changed", "trackOpens" to false)
    private val newer = sent + ("body" to "Later local change")

    @Test fun lostResponseAndReorderedFieldsAreNotAConflict() {
        val persisted = mapOf("trackOpens" to false, "body" to "Changed")
        assertEquals(OutboxRefresh.Adopt, outboxRefresh(4, 5, before, sent, persisted, sent))
        assertEquals(OutboxRefresh.Rebase, outboxRefresh(4, 5, before, newer, persisted, sent))
    }

    @Test fun olderReadsKeepTheRetryKeyAndOtherEditorsRequireADecision() {
        for (revision in listOf(3, 4)) {
            assertEquals(OutboxRefresh.Keep, outboxRefresh(4, revision, before, sent, before, sent))
        }
        assertEquals(OutboxRefresh.Rebase, outboxRefresh(4, 5, before, sent, before, sent))
        assertEquals(OutboxRefresh.Conflict, outboxRefresh(4, 5, before, sent, newer, sent))
    }
}
