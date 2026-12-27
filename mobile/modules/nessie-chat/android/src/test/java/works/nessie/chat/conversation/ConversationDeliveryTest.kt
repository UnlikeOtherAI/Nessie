package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ConversationDeliveryTest {
    @Test
    fun agentDisplayLabelCannotNotifyAHumanOrOverflowTheMessage() {
        val message = agentPanelMessage("Hi", "Sam", "agent-1", "retry")
        assertEquals("@Sam Hi", message.getString("content"))
        assertEquals(0, message.getJSONArray("channelMentionUserIds").length())
        assertEquals("agent-1", message.getJSONArray("agentMentions").getJSONObject(0).getString("agentId"))
        assertEquals("retry", message.getString("clientMessageId"))
        val tagged = agentPanelMessage("Hi @Alex", "Sam", "agent-1", "new")
        assertEquals("Hi @Alex", tagged.getString("content"))
        assertFalse(tagged.has("channelMentionUserIds"))
        val full = "🦊".repeat(2000)
        assertEquals(full, agentPanelMessage(full, "Sam", "agent-1", "full").getString("content"))
    }

    @Test
    fun mentionsMatchWholePickedNamesAcrossLanguages() {
        assertTrue(conversationContainsMention("Díky, @Eliška Nová!", "Eliška Nová"))
        assertTrue(conversationContainsMention("(@Łukasz)", "Łukasz"))
        assertFalse(conversationContainsMention("Napiš @Eliška Nováková.", "Eliška Nová"))
        assertFalse(conversationContainsMention("eli@Eliška", "Eliška"))
    }

    @Test
    fun onlyVisibleMatchingMessageByTheViewerReplacesPendingSend() {
        assertTrue(conversationSendArrived("send", "send", "user", "me", "me", false))
        assertFalse(conversationSendArrived("send", "send", "assistant", "me", "me", false))
        assertFalse(conversationSendArrived("send", "send", "user", "other", "me", false))
        assertFalse(conversationSendArrived("send", "send", "user", "me", "me", true))
        assertFalse(conversationSendArrived("send", "", "user", "me", "me", false))
    }

    @Test
    fun aRefusalOnRetryCannotDisproveAnEarlierSend() {
        assertTrue(conversationRefusalSettles("HTTP_422", requested = false, accepted = false))
        assertFalse(conversationRefusalSettles("HTTP_422", requested = true, accepted = false))
        assertFalse(conversationRefusalSettles("HTTP_422", requested = false, accepted = true))
        assertFalse(conversationRefusalSettles("HTTP_500", requested = false, accepted = false))
    }
}
