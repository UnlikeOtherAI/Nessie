package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Test

class OutboxRecoveryTest {
    private val shown = OutboxSnapshot(4, mapOf("subject" to "Budget", "body" to "First", "trackOpens" to true),
        email = true, endpoint = "primary", address = "alex@example.invalid")
    private val typed = shown.message + ("body" to "Changed")
    private val later = typed + ("body" to "Later local change")

    private fun server(words: Map<String, Any>, revision: Int = 5, endpoint: String = "primary", editable: Boolean = true) =
        shown.copy(revision = revision, message = words, endpoint = endpoint, editable = editable)

    private fun refresh(latest: OutboxSnapshot, draft: Map<String, Any>, sent: Map<String, Any>? = null) =
        outboxRefresh(shown, latest, draft, sent)

    @Test fun lostResponseAndReorderedFieldsAreNotAConflict() {
        val persisted = server(mapOf("trackOpens" to true, "body" to "Changed", "subject" to "Budget"))
        assertEquals(OutboxRefresh.Keep, refresh(persisted, typed, typed))
        // Words typed after the save that never answered are saved over it.
        assertEquals(OutboxRefresh.Keep, refresh(persisted, later, typed))
        assertEquals(OutboxRefresh.Conflict, refresh(persisted, later))
    }

    @Test fun whatTheServerFillsInIsNotAChange() {
        val written = shown.message + mapOf("subject" to "\uFEFF  Budget\r\nreview \uFEFF", "body" to "A\r\nB", "cc" to "",
            "to" to "alex@example.invalid", "senderEndpointId" to "primary")
        val kept = server(mapOf("subject" to "Budget review", "body" to "A\nB", "trackOpens" to true))
        assertEquals(true, shown.acknowledges(written, kept))
        assertEquals(OutboxRefresh.Keep, refresh(kept, written))
        // A space typed at the end of the subject is no reason to save.
        assertEquals(shown.settled(), shown.settled(shown.message + ("subject" to "Budget ")))
    }

    @Test fun anotherSenderIsKeptAndTheDefaultOneIsImplied() {
        val chosen = shown.message + ("senderEndpointId" to "own")
        assertEquals(true, shown.acknowledges(chosen, server(chosen, endpoint = "own")))
        val changed = server(chosen, endpoint = "own")
        assertEquals(true, changed.acknowledges(chosen + ("senderEndpointId" to "primary"), server(shown.message, revision = 6)))
    }

    @Test fun aSaveIsOursOnlyWhileNobodyHasChangedItSince() {
        assertEquals(true, shown.acknowledges(typed, server(typed)))
        assertEquals(false, shown.acknowledges(typed, server(later)))
        assertEquals(false, shown.acknowledges(typed, server(typed, revision = 6)))
    }

    @Test fun otherEditorsRequireADecision() {
        val theirs = shown.message + ("body" to "Their words")
        assertEquals(OutboxRefresh.Conflict, refresh(server(theirs), typed))
        assertEquals(OutboxRefresh.Adopt, refresh(server(theirs), shown.message))
        // A new revision with the same words leaves both the page and what was typed alone.
        assertEquals(OutboxRefresh.Keep, refresh(server(shown.message), typed))
        assertEquals(OutboxRefresh.Keep, refresh(server(shown.message), shown.message))
        assertEquals(OutboxRefresh.Conflict, refresh(server(shown.message, editable = false), typed))
    }
}
