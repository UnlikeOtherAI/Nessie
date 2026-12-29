package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ConversationCallsTest {
    @Test fun multipleAccountsOpenManagementWhileMissingAccountsOfferConnection() {
        val microsoft = "/admin/apps/integrations/microsoft-365"
        assertEquals("Connected accounts" to "/settings/accounts", callAccountAction("GOOGLE_ACCOUNT_AMBIGUOUS"))
        assertEquals("Manage Microsoft 365" to microsoft, callAccountAction("MICROSOFT_ACCOUNT_AMBIGUOUS"))
        assertEquals("Connect Google" to "/settings/accounts", callAccountAction("GOOGLE_NOT_CONNECTED"))
        assertEquals("Connect Microsoft" to microsoft, callAccountAction("MICROSOFT_NOT_CONNECTED"))
        assertNull(callAccountAction("CALL_START_FAILED"))
        assertNull(callAccountAction("GOOGLE_LINK_FAILED"))
    }

    @Test fun answeringEndsTheRingButOnlyTheMeetingEndingRetiresJoin() {
        val call = IncomingCall("first", "design", "Design", "ada", "Ada", "https://meet.example/a", 100L, 4)
        assertFalse(IncomingCallEnd(5, null).meetingHasEnded(call))
        assertTrue(IncomingCallEnd(6, 6).meetingHasEnded(call))
        assertFalse(IncomingCallEnd(6, 6).meetingHasEnded(call.copy(revision = 7)))
    }

    @Test fun aSecondInvitationDoesNotSilenceTheFirstOrLoseItsOwnRingtone() {
        val first = IncomingCall("first", "design", "Design", "ada", "Ada", "https://meet.example/a", 100L, 1)
        val next = first.copy(callId = "second", channelId = "research", channelName = "Research", expiresAt = 150L)
        assertFalse(hasRingingInvite(emptyList(), first))
        assertTrue(hasRingingInvite(listOf(first, next), first))
        assertTrue(hasRingingInvite(listOf(next), next))
        assertFalse(hasRingingInvite(listOf(next), first))
        assertFalse(hasRingingInvite(listOf(first), first.copy(channelId = "other")))
    }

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
