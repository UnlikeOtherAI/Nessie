package works.nessie.chat

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class NewMessageAddressTest {
    private val sam = NewMessageRecipient("person", false, "Sam")
    private val agent = NewMessageRecipient("agent", true, "Sam")

    @Test
    fun reopeningShowsTheRecipientsThatCreatedTheRoom() {
        val address = NewMessageAddress().toggle(sam, false).toggle(agent, false)
        val saved = JSONObject().put("address", address.stored()).put("content", "Díky")
        val recovered = NewMessageAddress.restore(JSONObject(saved.toString()))
        assertEquals(listOf(sam, agent), recovered.entries)
        assertEquals("person", recovered.body().getJSONArray("userIds").getString(0))
        assertEquals("agent", recovered.body().getJSONArray("agentIds").getString(0))
        assertEquals(setOf(sam.key), recovered.toggle(agent, false).keys)
        assertTrue(NewMessageAddress.restore(JSONObject()).entries.isEmpty())
    }

    @Test
    fun theKindIsPartOfTheAddressAndAnExclusiveRecipientReplacesTheGroup() {
        val twin = agent.copy(id = sam.id)
        val both = NewMessageAddress().toggle(sam, false).toggle(twin, false)
        assertEquals(2, both.keys.size)
        assertEquals(listOf(twin), both.toggle(sam, false).entries)
        assertEquals(listOf(agent), both.toggle(agent, true).entries)
        assertTrue(NewMessageAddress(listOf(agent)).toggle(agent, true).entries.isEmpty())
    }
}
