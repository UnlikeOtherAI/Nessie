package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ConversationTranscriptDeltaTest {
    @Test fun aReplyNeedsAnOpenTopLevelMessageAndPostingAccess() {
        val room = JSONObject().put("viewerCanPost", true).put("viewerIsMember", true)
        val root = msg("root", "01", "original")
        val child = msg("child", "02", "reply") { put("rootMessageId", "root") }
        assertNull(conversationPostRefusal(room, "root", root))
        assertFalse(conversationReplyRoot("root", null))
        assertNotNull(conversationPostRefusal(room, "child", child))
        assertNotNull(conversationPostRefusal(room, "root", root.put("requiresConfirmation", true)))
        root.remove("requiresConfirmation")
        assertNotNull(conversationPostRefusal(room, "root", root.put("deletedAt", "03")))
        root.remove("deletedAt")
        assertNotNull(conversationPostRefusal(room.put("viewerIsMember", false), "root", root))
        val state = ConversationTranscriptState()
        state.parent = child
        assertNull(state.latestReadable("child"))
    }

    private fun msg(id: String, createdAt: String, content: String, extra: JSONObject.() -> Unit = {}): JSONObject =
        JSONObject()
            .put("id", id)
            .put("createdAt", createdAt)
            .put("content", content)
            .apply(extra)

    @Test fun messageChangesRequirePermissionAndTheCurrentReadableRow() {
        val state = ConversationTranscriptState()
        val changes = ConversationMessageChanges()
        val previous = msg("one", "01", "Original")
        val updated = msg("one", "01", "Edited elsewhere")
        state.parent = updated
        assertSame(updated, changes.writableTarget(previous, state, true))
        assertNull(changes.writableTarget(previous, state, false))
        state.parent = null
        assertNull(changes.writableTarget(previous, state, true))
        state.rows = listOf(updated)
        assertSame(updated, changes.writableTarget(previous, state, true))
        state.rows = listOf(msg("one", "01", "") { put("deletedAt", "03") })
        assertNull(changes.writableTarget(previous, state, true))
        state.rows = listOf(msg("one", "01", "") { put("restricted", true) })
        assertNull(changes.writableTarget(previous, state, true))
    }

    @Test fun aNewSelectionOwnsItsHighlightAndADeletedTargetIsUnavailable() {
        val rows = listOf(msg("one", "01", "Earlier"), msg("two", "02", "") { put("deletedAt", "03") })
        val earlier = TranscriptJump("two").select("one")
        assertEquals(0, earlier.indexIn(rows))
        assertNotEquals(earlier, earlier.select("one"))
        assertEquals(-1, earlier.select("two").indexIn(rows))
        assertEquals(-1, earlier.select("absent").indexIn(rows))
    }

    @Test fun newMessagesStillAdvanceReadStateWithoutClearingManualMarks() {
        val state = ConversationTranscriptState()
        state.parent = msg("root", "01", "") { put("deletedAt", "05") }
        state.rows = listOf(
            msg("seen", "02", "reply"),
            msg("hidden", "03", "") { put("restricted", true) },
            msg("gone", "04", "") { put("deletedAt", "05") },
        )
        assertEquals("seen", state.latestReadable("root")?.id)
        assertNull(state.latestReadable("other"))
        assertFalse(state.beginRead("root", "seen").has("preserveUnreadMarks"))
        val next = state.beginRead("root", "new")
        assertEquals(true, next.get("preserveUnreadMarks"))
        assertEquals("root", next.text("rootMessageId"))
        assertEquals("new", next.text("lastReadMessageId"))
        state.withdraw()
        assertEquals(0, state.beginRead("", "first").length())
    }

    @Test fun mergesScrolledOlderPageEditsReactionsAndTombstonesInPlace() {
        val initial = listOf(
            msg("m1", "2026-12-23T10:00:00Z", "Older page message 1"),
            msg("m2", "2026-12-23T10:01:00Z", "Older page message 2"),
            msg("m3", "2026-12-23T10:02:00Z", "Latest message 3"),
        )
        val delta = listOf(
            msg("m1", "2026-12-23T10:00:00Z", "Older page message 1 (edited)") {
                put("editedAt", "2026-12-23T10:05:00Z")
                put("reactions", JSONArray().put(JSONObject().put("emoji", "👍").put("count", 1)))
            },
            msg("m2", "2026-12-23T10:01:00Z", "") {
                put("deletedAt", "2026-12-23T10:05:30Z")
            },
            msg("m4", "2026-12-23T10:06:00Z", "Brand new message 4"),
        )

        val merged = conversationMerge(initial, delta)
        assertEquals(listOf("m1", "m2", "m3", "m4"), merged.map { it.id })
        assertEquals("Older page message 1 (edited)", merged[0].text("content"))
        assertEquals("2026-12-23T10:05:00Z", merged[0].text("editedAt"))
        assertEquals(1, merged[0].getJSONArray("reactions").length())
        assertEquals("2026-12-23T10:05:30Z", merged[1].text("deletedAt"))
        assertEquals("Latest message 3", merged[2].text("content"))
        assertEquals("Brand new message 4", merged[3].text("content"))
    }
}
