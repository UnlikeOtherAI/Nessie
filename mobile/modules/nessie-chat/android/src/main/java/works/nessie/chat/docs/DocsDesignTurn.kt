package works.nessie.chat

import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

private const val TURN_REST = 2_000L

/** After this long the page stops saying that the designer is working. The conversation knows what became of it. */
private const val TURN_PATIENCE = 900_000L
private const val TURN_LONGEST = 220

/**
 * What this person last asked the designer for on a page, and what came back. The answer is read from their
 * conversation while the page is open, so they can stay and watch the page change. The same rules live in
 * ios/Docs/DocsDesignTurn.swift.
 */
internal class DocsDesignTurn {
    /** [sentAt] is the server's time of the message: only what was said after it can answer it. */
    data class Question(val thread: String, val sentAt: String, val asked: Long)

    /** Null while the designer owes no answer. */
    var question by mutableStateOf<Question?>(null)
        private set

    /** The designer's last words, without their formatting. */
    var answer by mutableStateOf<String?>(null)
        private set

    /** What was typed for the designer and has not been sent. */
    var words by mutableStateOf("")

    /** The person went to the conversation, where the answer is: it is not said again over the page. */
    var isReadInChat = false

    fun began(thread: String, sentAt: String) {
        if (sentAt.isEmpty()) return
        answer = null
        isReadInChat = false
        question = Question(thread, sentAt, System.currentTimeMillis())
    }

    /** Waits for the answer to the question that is open now. Null when there is nothing to say about it. */
    suspend fun follow(session: PageSession): String? {
        val open = question ?: return null
        while (session.active() && System.currentTimeMillis() - open.asked < TURN_PATIENCE) {
            delay(TURN_REST)
            val said = try {
                answered(open, session)
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                // One read that failed is followed by the next.
                Log.w("Docs", "the designer's answer was not read", error)
                null
            } ?: continue
            if (question != open) return null
            question = null
            answer = said
            return if (isReadInChat) null else said
        }
        if (question == open) question = null
        return null
    }

    /** The designer can say something on the way: its last words are the answer once it has stopped working. */
    private suspend fun answered(question: Question, session: PageSession): String? =
        withContext(PageReadMode(forceNetwork = true)) {
            val thread = "/api/v1/messaging/threads/${segment(question.thread)}"
            val said = session.page(clientsQuery("$thread/messages", mapOf("fromCreatedAt" to question.sentAt)))
                .rows("data").filter { it.text("role") == "assistant" }.map(session.copy::messageText)
                .lastOrNull(String::isNotEmpty)
            if (said == null || session.get("$thread/thinking").rows("runs").isNotEmpty()) {
                null
            } else {
                DocsContent.read(said).line(TURN_LONGEST)
            }
        }
}
