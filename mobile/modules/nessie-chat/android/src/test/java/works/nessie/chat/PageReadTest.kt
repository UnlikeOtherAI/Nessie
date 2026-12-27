package works.nessie.chat

import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class PageReadTest {
    private val current = Read(value = "previous", loading = false)

    @Test fun anExpiredReadingCannotShowAnAgentAsOnline() {
        val value = org.json.JSONObject().put("availability", "online").put("validUntil", "2026-12-25T12:00:00.000Z")
        val expiry = java.time.Instant.parse("2026-12-25T12:00:00Z").toEpochMilli()
        assertEquals("online", agentAvailabilityState(value, expiry - 1))
        assertEquals("unknown", agentAvailabilityState(value, expiry))
        assertEquals("offline", agentAvailabilityState(value.put("availability", "offline"), expiry - 1))
    }

    @Test fun onlyAnUnseededReadShowsTheLoadingState() {
        assertTrue(Read<String>().initialLoading)
        assertFalse(current.copy(loading = true).initialLoading)
        assertFalse(Read(value = emptyList<String>()).initialLoading)
        assertFalse(Read<String>(loading = false, failed = true).initialLoading)
    }

    @Test fun anEmptyTranscriptRetainsItsDeltaCursorAndCannotReturnAfterWithdrawal() {
        val state = ConversationTranscriptState()
        val cached = TranscriptSeed(emptyList(), null, "", "2026-12-25T12:00:00Z")
        cached.applyTo(state)
        assertTrue(state.ready && state.seeded)
        assertFalse(state.confirmed)
        assertEquals(cached.syncAt, state.deltaSyncAt)
        state.withdraw()
        cached.applyTo(state)
        assertTrue(state.withdrawn)
        assertFalse(state.ready)
        assertEquals("", state.deltaSyncAt)
    }

    @Test fun financeSettingsUseFinanceRatherThanAdminPage() {
        val page = PageRoute("owner", "/admin/agents", "team", "user", "org", 1)
        assertTrue(page.isAdminPage)
        for (address in listOf("/admin/finance", "/admin/finance?section=labels")) {
            val finance = page.copy(address = address)
            assertFalse(finance.isAdminPage)
        }
    }

    @Test fun yourSettingsDrawTheirNativeAdminPage() {
        val page = PageRoute("owner", "/settings/profile", "team", "user", "org", 1)
        assertTrue(page.isAdminPage)
        assertFalse(page.copy(address = "/channels/one").isAdminPage)
    }

    @Test fun meetingInvitationsAreNeverAutomaticallyRepeated() {
        val request = pageJsonBody("POST", "/api/v1/comms/calendar/meetings", "{}")
        assertTrue(request.isOneShot())
        assertEquals(2L, request.contentLength())
        assertFalse(pageJsonBody("POST", "/api/v1/comms/calendar/availability", "{}").isOneShot())
    }

    @Test fun simultaneousFailuresCoalesceAndRetryCanReplaceALostRequest() {
        val window = RenewalWindow()
        val first = -1234L
        val retryAt = first + RENEWAL_TIMEOUT_MS * 1_000_000
        assertTrue(window.acquire(first))
        assertFalse(window.acquire(first))
        assertFalse(window.acquire(retryAt - 1))
        assertTrue(window.acquire(retryAt))
        assertFalse(window.acquire(retryAt))
    }

    @Test fun renewalKeepsTheEditorBusyUntilTheNewRevisionCancelsTheOldRead() = runBlocking {
        try {
            current.failedRead(PageFailure("HTTP_401"), false) { pending ->
                assertTrue(pending.loading)
                assertFalse(pending.failed)
                assertEquals("previous", pending.value)
                throw CancellationException("new grant")
            }
            fail("A superseded read published an error")
        } catch (cancelled: CancellationException) {
            assertEquals("new grant", cancelled.message)
        }
    }

    @Test fun sensitiveReadsHideDataImmediatelyAndAnUnansweredRenewalOffersRetry() = runBlocking {
        val timeout = current.failedRead(PageFailure("HTTP_401"), true) { pending ->
            assertNull(pending.value)
            assertTrue(pending.accessLost)
            assertFalse(pending.denied)
            assertTrue(pending.loading)
            assertFalse(pending.failed)
        }
        assertNull(timeout.value)
        assertTrue(timeout.failed)
        assertFalse(timeout.denied)
        assertFalse(timeout.loading)
    }

    @Test fun refusalClearsImmediatelyAndTransientErrorsRetainTheSnapshot() = runBlocking {
        for (code in listOf("HTTP_403", "HTTP_404")) {
            val refusal = current.failedRead(PageFailure(code), false) { fail("Unexpected renewal") }
            assertTrue(refusal.accessLost)
            assertTrue(refusal.denied)
            assertTrue(refusal.failed)
            assertNull(refusal.value)
        }
        val offline = current.failedRead(IOException(), true) { fail("Unexpected renewal") }
        assertEquals("previous", offline.value)
        assertTrue(offline.failed)
        assertFalse(offline.loading)
    }
}
