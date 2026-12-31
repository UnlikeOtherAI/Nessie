package works.nessie.chat

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ConversationTabsTest {
    @Test fun aSharedFileCursorBelongsOnlyToItsList() {
        assertEquals("next", sharedFilesCursor("room", "", "room", "next"))
        assertEquals("next", sharedFilesCursor("room", "chat", "chat", "next"))
        assertEquals("", sharedFilesCursor("room", "chat", "room", "next"))
        assertEquals("", sharedFilesCursor("room", "", "chat", "next"))
        assertEquals("", sharedFilesCursor("room", "", null, "next"))
        assertEquals("", sharedFilesCursor("room", "", "room", null))
    }

    @Test fun completedTriggersKeepTheirOwnOutcomesAcrossOverlappingPages() {
        fun row(id: String, outcome: String) =
            JSONObject().put("trigger", JSONObject().put("id", id)).put("lastOutcome", outcome)
        val one = row("a", "succeeded")
        val two = row("b", "failed")
        val three = row("c", "cancelled")
        val first = Feed(listOf(one, two), "older", 3).after(emptyList(), ::completedTriggerId)
        assertEquals(listOf(one, two), first.items)
        val updated = row("b", "succeeded")
        val next = Feed(listOf(updated, three), null, 3).after(first.items, ::completedTriggerId)
        assertEquals(listOf(one, updated, three), next.items)
        assertEquals(listOf("a", "b", "c"), next.items.map(::completedTriggerId))
        assertNull(next.next)
    }

    @Test fun aRefusalDropsExtraPagesUntilTheFirstPageIsReadAgain() {
        val first = JSONObject()
        val older = ConversationTail(listOf(JSONObject()), "older")
        val interrupted = older.afterFailure(PageFailure("HTTP_503"), first, "older")
        assertEquals(older.extra, interrupted.extra)
        assertEquals("older", interrupted.failedCursor)
        val denied = interrupted.afterFailure(PageFailure("HTTP_403"), first, "older")
        assertNull(denied.failedCursor)
        assertTrue(denied.extra.isEmpty())
        assertNull(denied.next)
        assertTrue(denied.denies(first))
        assertFalse(denied.denies(JSONObject()))
    }

    @Test fun anEmptyPageStillLeadsToOlderConversationsAndExchanges() {
        assertEquals(ConversationResults.Pending, conversationResults(false, false, "", true))
        assertEquals(ConversationResults.Pending, conversationResults(false, false, "older", false))
        assertEquals(ConversationResults.Pending, conversationResults(false, true, "", false))
        assertEquals(ConversationResults.Items, conversationResults(true, true, "", true))
        assertEquals(ConversationResults.Empty, conversationResults(false, false, "", false))
    }

    @Test fun generatedRoomNamesFollowTheAgentWithoutReplacingExplicitTitles() {
        assertEquals("New name", conversationHeading(null, "Old name", "", "New name"))
        assertEquals("Briefs", conversationHeading(null, "Briefs", "briefs", "New name"))
        assertEquals("Monday", conversationHeading("Monday", "Old name", "", "New name"))
        assertEquals("Working group", conversationHeading(null, "Working group", "", null))
    }

    @Test fun latestEntryRequiresAnOrdinaryConversationWithTheSameRoomAndAgent() {
        val thread = "846babe9-0635-4674-b3ce-5bf8f8345522"
        val entry = DirectEntry("studio", "general")
        assertTrue(entry.accepts("room", "room", "studio", thread, false))
        assertFalse(entry.accepts("room", "other", "studio", thread, false))
        assertFalse(entry.accepts("room", "room", "other", thread, false))
        assertFalse(entry.accepts("room", "room", "studio", thread, true))
        assertFalse(entry.accepts("room", "room", "studio", "bad", false))
        assertFalse(entry.copy(general = thread).accepts("room", "room", "studio", thread, false))
    }

    @Test fun aLinkCannotActivateAnUnavailableSectionOrReplaceAReply() {
        val controls = listOf("conversations", "messages", "files")
        assertEquals("messages", selectedConversationTab("conversations", controls, false))
        assertEquals("messages", selectedConversationTab("triggers", controls, false))
        assertEquals("messages", selectedConversationTab("files", controls, true))
        assertEquals("files", selectedConversationTab("files", controls, false))
    }

    @Test fun readerCanSeeSourcesWithoutManagementRights() {
        assertEquals(TriggerReader.Participant, triggerAccess(false, false, false, true, false).reader)
        assertEquals(TriggerReader.Personal, triggerAccess(false, true, true, true, false).reader)
        assertEquals(TriggerReader.Manager, triggerAccess(true, false, false, true, false).reader)
        assertEquals(TriggerAccess(null, true), triggerAccess(true, true, false, true, false))
        assertFalse(triggerAccess(false, false, false, false, false).available)
        assertFalse(triggerAccess(true, false, false, true, true).available)
    }

    @Test fun onlyManuallyRunnableTriggersOfferRunNow() {
        assertTrue(canStartTrigger("active", "scheduled", false))
        assertTrue(canStartTrigger("active", "webhook", false))
        assertFalse(canStartTrigger("active", "webhook", true))
        assertFalse(canStartTrigger("paused", "manual", false))
        assertFalse(canStartTrigger("active", "event", false))
    }

    @Test fun aConversationThreadMustBeItsOwnRoomAndAgents() {
        assertTrue(matchesDirectThread("a", "t", "g", "p", "a", "t", "p", false))
        assertFalse(matchesDirectThread("a", "t", "g", "p", "b", "t", "p", false))
        assertFalse(matchesDirectThread("a", "t", "g", "p", "a", "t", "q", false))
        assertFalse(matchesDirectThread("a", "t", "g", "p", "a", "u", "p", false))
        assertFalse(matchesDirectThread("a", "t", "g", "p", "a", "t", "p", null))
        assertFalse(matchesDirectThread("a", "g", "g", "p", "a", "g", "p", false))
    }

    @Test fun readingTriggersDoesNotGrantEmailSetup() {
        assertTrue(allowsEmailSetup(true, "", false, null))
        assertTrue(allowsEmailSetup(true, "", false, listOf("admin", "comms")))
        assertFalse(allowsEmailSetup(true, "", false, listOf("channels", "comms")))
        assertFalse(allowsEmailSetup(true, "", false, listOf("admin")))
        assertFalse(allowsEmailSetup(true, "", true, null))
        assertFalse(allowsEmailSetup(false, "", false, null))
        assertFalse(allowsEmailSetup(true, "system", false, null))
    }
}
