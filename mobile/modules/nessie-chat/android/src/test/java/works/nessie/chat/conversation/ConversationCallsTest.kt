package works.nessie.chat

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ConversationCallsTest {
    @Test fun cancellationBelongsToTheCallerAndOnlyAcceptedInviteesCanAlsoEndAnActiveCall() {
        assertTrue(canFinishConversationCall("ringing", "me", "me", null))
        assertFalse(canFinishConversationCall("ringing", "other", "me", "ringing"))
        assertTrue(canFinishConversationCall("active", "me", "me", null))
        assertTrue(canFinishConversationCall("active", "other", "me", "accepted"))
        for (answer in listOf("ringing", "missed", "declined", "cancelled", null)) {
            assertFalse(canFinishConversationCall("active", "other", "me", answer))
        }
        assertFalse(canFinishConversationCall("ended", "me", "me", null))
    }
}
