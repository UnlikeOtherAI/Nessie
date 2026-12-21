package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Test

class ConversationIdeasTest {
    @Test fun onlyPresentCompleteSafeSetsInTheirOriginalOrder() {
        val questions = listOf("What changed?", "À relire ?", "¿Qué falta?")
        val fallback = "How can you help?"
        assertEquals(questions, conversationIdeas(questions, fallback))
        assertEquals(listOf(fallback), conversationIdeas(questions.take(2), fallback))
        val held = "password=" + "fixture".repeat(3)
        assertEquals(listOf(fallback), conversationIdeas(questions.take(2) + held, fallback))
    }
}
