package works.nessie.chat

import org.junit.Assert.*
import org.junit.Test

class ConversationTabsTest {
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
}
