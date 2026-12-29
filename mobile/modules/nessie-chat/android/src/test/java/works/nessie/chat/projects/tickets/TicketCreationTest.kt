package works.nessie.chat

import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Test

class TicketCreationTest {
    @Test fun cachedDestinationsWaitForBothReadsAndCanRecover() {
        val loaded = Read(value = listOf("available"), loading = false)
        val checking = loaded.copy(loading = true)
        val failed = loaded.copy(failed = true)
        for (unready in listOf(checking, failed, failed.copy(value = null))) {
            assertEquals(false, ticketDestinationReady(unready, loaded))
            assertEquals(false, ticketDestinationReady(loaded, unready))
        }
        assertEquals(true, ticketDestinationReady(loaded, loaded))
    }

    @Test fun missingReceiptsAndLostRepliesKeepTheDraftWithoutResending() = runBlocking {
        for (id in listOf("", "bogus", "1-2-3-4-5")) {
            var calls = 0
            val failure = runCatching { confirmedTicketId { calls++; id } }.exceptionOrNull()
            assertEquals(1, calls)
            assertEquals("TICKET_CREATE_UNCONFIRMED", (failure as PageFailure).code)
        }
        for (error in listOf(IOException(), PageFailure("HTTP_503"), PageFailure("HTTP_408"))) {
            val failure = runCatching { confirmedTicketId { throw error } }.exceptionOrNull()
            assertEquals("TICKET_CREATE_UNCONFIRMED", (failure as PageFailure).code)
        }
    }

    @Test fun confirmationRefusalAndCancellationRemainDistinct() = runBlocking {
        val id = "c3000000-0000-4000-8000-000000000009"
        assertEquals(id, confirmedTicketId { id })
        for (error in listOf(PageFailure("HTTP_403"), PageFailure("HTTP_409"), CancellationException())) {
            assertSame(error, runCatching { confirmedTicketId { throw error } }.exceptionOrNull())
        }
    }
}
