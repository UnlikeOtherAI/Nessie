package works.nessie.chat

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test

class AppBooksChoiceTest {
    private val primary = JSONObject().put("id", "one")
    private val other = JSONObject().put("id", "two")

    @Test
    fun linkedRequestRequiresItsOwnAccount() {
        val linked = AppBooksChoice("one", mapOf("connection" to "two", "proposal" to "review"))
        assertNull(linked.connection(listOf(primary)))
        assertSame(other, linked.connection(listOf(primary, other)))
        assertEquals("review", linked.proposalId)
        assertNull(AppBooksChoice("one", mapOf("proposal" to "review")).proposalId)
    }

    @Test
    fun manualChoiceSurvivesReorderingAndNeverFallsBack() {
        val picked = AppBooksChoice("one")
        assertSame(primary, picked.connection(listOf(other, primary)))
        assertNull(picked.connection(listOf(other)))
        assertNull(picked.proposalId)
    }
}
