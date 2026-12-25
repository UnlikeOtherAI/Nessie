package works.nessie.chat

import androidx.compose.runtime.*
import java.io.IOException
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * What one session screen holds between reads of the session, and what it keeps on the device: the words typed and
 * not sent, and a send whose outcome is not known. A request's answer is never kept. The file is on the person's own
 * shelf, so it goes when their account leaves. Ported from the web's t3-session/composer-draft.ts.
 */
internal class DevSessionModel(
    private val session: PageSession, private val base: String, private val scope: CoroutineScope,
    private val store: ClientDraftStore, var refresh: () -> Unit,
) {
    val composer = DevSessionAction(scope)
    val answered = mutableStateMapOf<String, String>()
    var text by mutableStateOf("")
        private set

    /** The command on its way, with its id, kind, message and whether the server has it. */
    var attempt by mutableStateOf<JSONObject?>(null)
        private set

    /** False until what was left has been read, so nothing typed is written over it. */
    var restored by mutableStateOf(false)
        private set
    var saveFailed by mutableStateOf(false)
        private set
    private var saving by mutableStateOf(false)

    /** The ids of sent messages the transcript shows as received. */
    var delivered by mutableStateOf(emptySet<String>())
    var showsEarlier by mutableStateOf(false)
    private val cards = mutableMapOf<String, DevSessionAction>()

    val held get() = !restored || saving || composer.busy || composer.unconfirmed || attempt != null

    /** The answer to one request is tracked on its own, so it survives the card leaving the list. */
    fun card(id: String) = cards.getOrPut(id) { DevSessionAction(scope) }

    fun edit(value: String) {
        text = value
        store.enqueueEdit(snapshot())
    }

    /** Brings back what was left, and follows a send from before the screen was left. */
    suspend fun restore() {
        if (restored) return
        val kept = try { store.read() } catch (_: IOException) { JSONObject() }
            catch (_: org.json.JSONException) { JSONObject() }
        text = kept.text("text")
        attempt = kept.optJSONObject("attempt")?.takeIf { it.text("kind") != "answer" && it.text("id").isNotEmpty() }
        restored = true
        attempt?.let {
            val body = cardJson("id" to it.text("id"), "kind" to it.text("kind"))
            if (it.has("message")) body.put("message", it.text("message"))
            bind()
            composer.recover(body, it.optBoolean("received"))
        }
    }

    /**
     * Sends a message or an interrupt. The command is on the device before it leaves, so a reload retries that one and
     * never makes a second.
     */
    fun send(kind: String) {
        if (held) return
        val body = cardJson("id" to UUID.randomUUID().toString(), "kind" to kind)
        if (kind != "interrupt") body.put("message", text)
        saving = true
        saveFailed = false
        attempt = JSONObject(body.toString()).put("received", false)
        scope.launch {
            try {
                store.save(snapshot())
                bind()
                composer.submit(session, base, body)
            } catch (_: IOException) {
                attempt = null
                saveFailed = true
            } finally { saving = false }
        }
    }

    /** Declines the waiting approval with what was typed. */
    fun decline(request: String) {
        if (held) return
        saveFailed = false
        answered[request] = "decline"
        composer.onReceived = {
            attempt = null
            edit("")
        }
        composer.onRefused = {
            answered[request] = "refused"
            refresh()
        }
        composer.submit(session, base, cardJson(
            "id" to UUID.randomUUID().toString(), "kind" to "answer",
            "answer" to cardJson("decision" to "decline", "feedback" to text, "requestId" to request),
        ))
    }

    /** The computer has finished with the command: the words stay, the command goes. */
    fun settled() {
        val done = composer.state == "accepted" || composer.state == "failed"
        if (done && attempt?.text("id") == composer.settledId) {
            attempt = null
            store.enqueueEdit(snapshot())
        }
    }

    private fun bind() {
        composer.onReceived = {
            val current = attempt
            if (current != null) {
                if (current.text("kind") != "interrupt") text = ""
                attempt = JSONObject(current.toString()).put("received", true)
                store.enqueueEdit(snapshot())
            }
        }
        composer.onRefused = {
            if (attempt?.text("id") == composer.submittedId) {
                attempt = null
                store.enqueueEdit(snapshot())
            }
            refresh()
        }
    }

    /** A draft holding a detected credential is never stored. */
    private fun snapshot(): JSONObject {
        val message = attempt?.text("message").orEmpty()
        val secret = ChatSecretScan.capture(text) != null || ChatSecretScan.capture(message) != null
        val empty = secret || (text.isEmpty() && attempt == null)
        return if (empty) JSONObject() else cardJson("text" to text).apply { attempt?.let { put("attempt", it) } }
    }
}
