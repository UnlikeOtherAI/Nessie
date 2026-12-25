package works.nessie.chat

import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.json.JSONObject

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
            if (said.isWhole && !isReadInChat) read(open, session)
            if (question != open) return null
            answer = said.line
            // Whoever waits here is let go with the question.
            question = null
            return if (isReadInChat) null else said.line
        }
        if (question == open) question = null
        return null
    }

    /** [isWhole] when these are all the words the designer said: nothing is left to read in the conversation. */
    private class Said(val line: String, val isWhole: Boolean)

    private fun thread(question: Question) = "/api/v1/messaging/threads/${segment(question.thread)}"

    /** Said in full over the page, the answer does not wait as unread in Channels. A mark that failed stays unread. */
    private suspend fun read(question: Question, session: PageSession) {
        try {
            session.post("${thread(question)}/read", JSONObject())
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            Log.w("Docs", "the designer's answer was not marked as read", error)
        }
    }

    /** The designer can say something on the way: its last words are the answer once it has stopped working. */
    private suspend fun answered(question: Question, session: PageSession): Said? =
        withContext(PageReadMode(forceNetwork = true)) {
            val base = thread(question)
            val said = session.page(clientsQuery("$base/messages", mapOf("fromCreatedAt" to question.sentAt)))
                .rows("data").filter { it.text("role") == "assistant" }.map(session.copy::messageText)
                .filter(String::isNotEmpty)
            if (said.isEmpty() || session.get("$base/thinking").rows("runs").isNotEmpty()) {
                null
            } else {
                val content = DocsContent.read(said.last())
                val line = content.line(TURN_LONGEST)
                Said(line, isWhole = said.size == 1 && line == content.line(Int.MAX_VALUE))
            }
        }
}
