package works.nessie.chat

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class AlertReadMarksTest {
    private val first = JSONObject().put("id", "one").put("readAt", JSONObject.NULL)
    private val second = JSONObject().put("id", "two").put("readAt", JSONObject.NULL)

    @Test fun openingAnotherPageDoesNotCancelAReadAlreadyInFlight() = runBlocking {
        val marks = AlertReadMarks()
        val owner = Job()
        val page = CoroutineScope(coroutineContext + owner)
        val reply = CompletableDeferred<Unit>()
        val steps = mutableListOf<String>()
        marks.submit(page, first.id, {
            steps.add("request")
            reply.await()
            steps.add("receipt")
        }) { steps.add("refresh departed page") }
        steps.add("open")
        owner.cancel()
        reply.complete(Unit)
        owner.join()
        assertEquals(listOf("request", "open", "receipt"), steps)
    }

    @Test fun independentAlertsCanFinishInEitherOrderAndOnlyAFailedReadRetries() = runBlocking {
        val marks = AlertReadMarks()
        val held = CompletableDeferred<Unit>()
        val writes = mutableListOf<String>()
        var refreshes = 0
        marks.submit(this, first.id, {
            writes.add("one")
            held.await()
            error("refused")
        }) { refreshes++ }
        marks.submit(this, first.id, { writes.add("duplicate") }) { refreshes++ }
        marks.submit(this, second.id, { writes.add("two") }) { refreshes++ }
        assertTrue(marks.unread(first))
        assertFalse(marks.unread(second))
        held.complete(Unit)
        yield()
        assertTrue(marks.failed(first.id))
        assertFalse(marks.failed(second.id))
        marks.submit(this, first.id, { writes.add("retry") }) { refreshes++ }
        marks.submit(this, second.id, { writes.add("already read") }) { refreshes++ }
        assertEquals(listOf("one", "two", "retry"), writes)
        assertEquals(2, refreshes)
        assertFalse(marks.unread(first))
        assertFalse(marks.failed(first.id))
    }

    @Test fun aBulkReceiptRetiresAnEarlierFailureAndTeamRetirementIsNotARetry() = runBlocking {
        val marks = AlertReadMarks()
        val held = CompletableDeferred<Unit>()
        marks.submit(this, first.id, { held.await(); error("late failure") }) { fail() }
        marks.confirmAll(listOf(first))
        held.complete(Unit)
        yield()
        assertFalse(marks.failed(first.id))
        assertFalse(marks.unread(first))
        marks.submit(this, second.id, { throw CancellationException("team changed") }) { fail() }
        assertFalse(marks.failed(second.id))
        assertTrue(marks.unread(second))
    }
}
