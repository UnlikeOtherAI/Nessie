package works.nessie.chat

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ConversationRoomFormTest {
    @Test fun anEditIncludesOnlyChangedFieldsAndClearsWithNull() {
        val room = JSONObject().put("label", "design").put("topic", "Plans").put("description", "Summary")
        val topic = roomEdits(room, "design", "  Next week  ", "Summary")
        assertEquals(1, topic.length())
        assertEquals("Next week", topic.getString("topic"))
        val clear = roomEdits(room, "design", "Plans", " ")
        assertTrue(clear.has("description") && clear.isNull("description"))
        assertEquals(0, roomEdits(room, "design", " Plans ", "Summary").length())
        assertEquals("new-design", roomEdits(room, "New Design", "Plans", "Summary").getString("label"))
    }
}
