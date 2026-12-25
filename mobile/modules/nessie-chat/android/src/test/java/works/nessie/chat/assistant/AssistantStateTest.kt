package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class AssistantStateTest {
    private fun state(session: String, vararg more: Pair<String, Any?>) =
        AssistantState.of(JSONObject(mapOf("session" to session, "enabled" to true, *more)).toString())

    private fun question(text: String) =
        JSONArray(listOf(JSONObject(mapOf("id" to 1, "role" to "user", "content" to text))))

    @Test
    fun readsWhatTheCoreSends() {
        val help = JSONObject("""{"passages":[{"title":"Days","text":["One"],"points":[{"icon":"eye","text":"Two"}],
            "steps":["Three"],"after":["Four"],"terms":[{"term":"Five","meaning":"Six"}]}],"guide":"https://a.io"}""")
        val read = state("a", "front" to "p", "offered" to JSONArray(listOf("p")),
            "help" to JSONObject().put("p", help),
            "open" to "chat", "failure" to JSONObject.NULL, "messages" to question("Hello"))
        assertEquals("p", read.front)
        assertEquals(setOf("p"), read.offered)
        assertEquals(AssistantView.Chat, read.open)
        assertEquals("", read.failure)
        assertEquals(listOf(AssistantMessage(1, true, "Hello")), read.messages)
        val passage = read.help.getValue("p").passages.single()
        assertEquals(listOf("One", "Two", "Three", "Four", "Five"), passage.text + passage.points.map { it.text } +
            passage.steps + passage.after + passage.terms.map { it.term })
        assertEquals("https://a.io", read.help.getValue("p").guide)
    }

    @Test
    fun marksOnlyWhatIsStrong() {
        assertEquals(listOf("Press " to false, "Day" to true, " twice" to false),
            helpRuns("Press <strong>Day</strong> twice").map { it.text to it.bold })
        assertEquals(listOf("Day" to true), helpRuns("<strong>Day</strong>").map { it.text to it.bold })
    }

    @Test
    fun aFailedQuestionComesBackAndAnotherSessionForgetsIt() {
        AssistantStore.show(state("a"))
        AssistantStore.write(" Hello ")
        assertEquals("Hello", AssistantStore.takeDraft())
        assertEquals("", AssistantStore.draft)
        AssistantStore.show(state("a", "busy" to true, "messages" to question("Hello")))
        AssistantStore.write("Next")
        assertNull(AssistantStore.takeDraft())
        AssistantStore.write("")
        AssistantStore.show(state("a", "failure" to "connection", "messages" to question("Hello")))
        assertEquals("Hello", AssistantStore.draft)
        AssistantStore.show(state("b"))
        assertEquals("", AssistantStore.draft)
    }

    @Test
    fun aDraftStopsAtTheLimit() {
        AssistantStore.write("a".repeat(AssistantStore.LONGEST + 1))
        assertEquals(AssistantStore.LONGEST, AssistantStore.draft.length)
    }
}
