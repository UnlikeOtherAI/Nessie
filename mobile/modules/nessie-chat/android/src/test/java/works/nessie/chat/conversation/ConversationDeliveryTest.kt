package works.nessie.chat

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ConversationDeliveryTest {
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
