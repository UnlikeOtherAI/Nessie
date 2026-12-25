package works.nessie.chat

import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.json.JSONObject

/** The one copy of the assistant's state on the native side. The conversation and its draft belong to the
 * signed-in session and to no screen, so they outlive the sheet and the page. */
internal object AssistantStore {
    /** The server's limit for one message, and the web's. */
    const val LONGEST = 4_000

    private val main by lazy { Handler(Looper.getMainLooper()) }

    var state by mutableStateOf(AssistantState())
        private set
    var draft by mutableStateOf("")
        private set

    /** What the person looked at last. It decides where the sheet opens, as the web's rail does. */
    var view by mutableStateOf(AssistantView.Help)
        private set

    /** The core sends the whole state, as JSON. */
    fun receive(wire: String) {
        val next = try { AssistantState.of(wire) } catch (error: Exception) {
            // The type of the failure only: the state holds what people wrote.
            Log.e("NessieAssistant", "The assistant's state could not be read: ${error.javaClass.simpleName}")
            return
        }
        main.post { show(next) }
    }

    internal fun show(next: AssistantState) {
        val last = state
        if (next.session != last.session) {
            draft = ""
            view = AssistantView.Help
        } else if (next.failure.isNotEmpty() && last.failure.isEmpty() && draft.isEmpty()) {
            // The question can be sent again as it was.
            draft = next.messages.lastOrNull { it.mine }?.content.orEmpty()
        }
        next.open?.let { view = it }
        state = next
    }

    fun write(text: String) { draft = text.take(LONGEST) }

    /** The draft on its way out, or null when there is nothing to send. */
    fun takeDraft(): String? {
        val text = draft.trim()
        if (!state.enabled || state.busy || text.isEmpty()) return null
        draft = ""
        return text
    }

    /** What a person did, for the core (`Assistant.receive`). */
    fun request(what: String, vararg more: Pair<String, String>): String =
        JSONObject(mapOf(*more, "session" to state.session, "do" to what)).toString()
}
