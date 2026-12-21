package works.nessie.chat

import org.junit.Assert.*
import org.junit.Test

class ConversationTabsTest {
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

    @Test fun participantNeedsBothAnOwnedThreadAndAnEnabledChoice() {
        val messages = "messages" to "Messages"
        val triggers = "triggers" to "Triggers"
        val tickets = "tickets" to "Tickets"
        val all = listOf(messages, triggers, tickets)
        assertEquals(listOf(messages), conversationTabs(all, null, false))
        assertEquals(listOf(messages, triggers), conversationTabs(all, null, true))
        assertEquals(listOf(messages), conversationTabs(all, listOf(messages), true))
        assertEquals(listOf(messages), conversationTabs(listOf(messages), all, false))
        assertEquals(all, conversationTabs(all, all, false))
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
