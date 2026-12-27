package works.nessie.progress

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LiveProgressTest {
    private val content = """{"state":"working","parts":"tickets","title":null,"detail":"Migrate","detailKey":null,
        "done":2,"total":5,"fraction":0.4,"stepDone":37,"stepTotal":61,"stepUnit":"invoices","changedAt":1790000000}"""

    private fun data(vararg changes: Pair<String, String>) = mapOf(
        "kind" to "live_progress", "id" to "one", "key" to "k", "agentName" to "CTO", "path" to "/channels/c",
        "revision" to "4", "ended" to "false", "removed" to "false", "content" to content) + changes

    @Test fun readsWhatTheServerSends() {
        val message = LiveProgressMessage.of(data())!!
        assertEquals(LiveProgressState.WORKING, message.content.state)
        assertTrue(message.content.countsTickets)
        assertNull(message.content.title)
        assertEquals("2/5", message.content.count)
        assertEquals("37/61 invoices", message.content.stepCount)
        assertEquals(1790000000000, message.content.changedAtMs)
        assertFalse(message.ended)
    }

    @Test fun keepsWorkingWithANewerServer() {
        val newer = content.replace("\"working\"", "\"reviewing\"")
            .replace("{\"state\"", "{\"colour\":\"red\",\"state\"")
        assertEquals(LiveProgressState.WORKING, LiveProgressMessage.of(data("content" to newer))!!.content.state)
        assertNull(LiveProgressMessage.of(data("content" to "{")))
        assertNull(LiveProgressMessage.of(data() - "key"))
        assertFalse(LiveProgressMessage.isOne(mapOf("kind" to "call.ring")))
    }

    @Test fun nothingToCountIsNoCount() {
        val column = content.replace("\"total\":5", "\"total\":0").replace("\"stepDone\":37", "\"stepDone\":null")
        val read = LiveProgressMessage.of(data("content" to column))!!.content
        assertNull(read.count)
        assertNull(read.stepCount)
    }

    @Test fun anOlderStateNeverReplacesANewerOne() {
        val seen = LiveProgressSeen(null)
        assertTrue(seen.advance("a", 3))
        assertTrue(seen.advance("a", 3))
        assertFalse(LiveProgressSeen(seen.saved()).advance("a", 2))
        assertTrue(LiveProgressSeen(seen.saved()).advance("b", 1))
    }

    @Test fun whatWasDismissedStaysAway() {
        val seen = LiveProgressSeen(null)
        seen.advance("a", 3)
        seen.dismiss("a")
        val later = LiveProgressSeen(seen.saved())
        assertTrue(later.isDismissed("a"))
        assertFalse(later.advance("a", 9))
        assertFalse(later.isDismissed("b"))
    }

    @Test fun forgetsTheOnesThatMovedLongestAgo() {
        val seen = LiveProgressSeen(null)
        (1..45).forEach { seen.advance("k$it", 5) }
        assertTrue(seen.advance("k1", 1))
        assertFalse(seen.advance("k45", 1))
    }
}
