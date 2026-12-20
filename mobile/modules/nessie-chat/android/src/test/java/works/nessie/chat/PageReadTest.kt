package works.nessie.chat

import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class PageReadTest {
    private val current = Read(value = "previous", loading = false)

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
            assertTrue(pending.loading)
            assertFalse(pending.failed)
        }
        assertNull(timeout.value)
        assertTrue(timeout.failed)
        assertFalse(timeout.loading)
    }

    @Test fun refusalClearsImmediatelyAndTransientErrorsRetainTheSnapshot() = runBlocking {
        for (code in listOf("HTTP_403", "HTTP_404")) {
            val refusal = current.failedRead(PageFailure(code), false) { fail("Unexpected renewal") }
            assertTrue(refusal.accessLost)
            assertTrue(refusal.failed)
            assertNull(refusal.value)
        }
        val offline = current.failedRead(IOException(), true) { fail("Unexpected renewal") }
        assertEquals("previous", offline.value)
        assertTrue(offline.failed)
        assertFalse(offline.loading)
    }
}
