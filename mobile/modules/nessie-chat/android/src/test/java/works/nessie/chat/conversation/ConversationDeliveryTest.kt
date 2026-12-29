package works.nessie.chat

import org.json.JSONObject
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
    fun agentTagDoesNotNotifyAHumanNamesakeOrFollowARemovedRecipient() {
        val agent = MentionTarget("agent", "agent", "Sam")
        val person = MentionTarget("user", "someone", "Sam")
        val candidates = listOf(agent, person)
        val body = JSONObject()
        addressMentions(body, "@Sam", listOf(agent.pick()), candidates, "me")
        assertEquals(0, body.getJSONArray("channelMentionUserIds").length())
        assertEquals("agent", body.getJSONArray("agentMentions").getJSONObject(0).getString("agentId"))
        val repeated = JSONObject()
        addressMentions(repeated, "@Sam @Sam", listOf(agent.pick()), candidates, "me")
        assertEquals(0, repeated.getJSONArray("channelMentionUserIds").length())
        val removed = JSONObject()
        val address = NewMessageAddress(listOf(NewMessageRecipient("someone", false, "Sam")))
        addressMentions(removed, "@Sam", listOf(agent.pick()), candidates, "me", address)
        assertFalse(removed.has("agentMentions"))
        assertEquals(0, removed.getJSONArray("channelMentionUserIds").length())
        val both = JSONObject()
        addressMentions(both, "@Sam a @Sam", listOf(agent.pick(), person.pick()), candidates, "me")
        assertEquals("someone", both.getJSONArray("channelMentionUserIds").getString(0))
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
