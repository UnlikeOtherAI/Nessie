package works.nessie.chat

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ConversationStarsTest {
    private fun dm() = JSONObject().put("type", "dm").put("id", "room")
    private val room = Star("channel", "room")
    private val agent = JSONObject().put("id", "helper")

    @Test fun roomAndSubjectStarsBelongToTheSameDirectChat() {
        val person = conversationStar(dm().put("dmUserId", "peer"), null)
        val helper = conversationStar(dm(), agent)
        assertEquals(Star("user", "peer"), person)
        assertEquals(Star("agent", "helper"), helper)
        assertEquals(listOf(room), person.savedIn(setOf(room, helper), "room"))
        assertEquals(listOf(helper, room), helper.savedIn(setOf(person, room, helper), "room"))
        assertTrue(person.matchesPreference(JSONObject().put("type", "channel").put("id", "room"), "room"))
        assertFalse(person.matchesPreference(JSONObject().put("type", "project").put("id", "room"), "room"))
    }

    @Test fun aGroupOrDifferentHomeKeepsItsOwnStar() {
        assertEquals(room, conversationStar(dm().put("isGroupDm", true), agent))
        assertEquals(room, conversationStar(dm(), agent.put("homeChannelId", "elsewhere")))
        assertEquals(room, conversationStar(dm().put("type", "standard"), agent))
    }

    @Test fun onlyThePersonalAssistantUsesASystemManagedAgentStar() {
        assertEquals(room, conversationStar(dm().put("systemChannelType", "system_agent"), agent))
        val managed = agent.put("systemManaged", true)
        assertEquals(room, conversationStar(dm(), managed))
        assertEquals(Star("agent", "helper"),
            conversationStar(dm().put("systemChannelType", "personal_assistant"), managed))
    }
}
