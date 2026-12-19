package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject
import works.nessie.ui.*
import java.util.UUID

/** Routes the existing local recognizer to one composer. No audio is sent through the page. */
internal class PageDictation(private val publish: (String, String) -> Unit) {
    private var connected = false
    private val pending = mutableMapOf<String, Pair<String, CompletableDeferred<JSONObject>>>()
    private var owner: String? = null
    private var result: CompletableDeferred<JSONObject>? = null

    @Synchronized fun connect(value: Boolean) {
        connected = value
        if (!value) {
            owner?.let(::retire)
            pending.values.forEach { it.second.cancel() }
            pending.clear()
        }
    }
    @Synchronized fun reply(id: String, json: String) {
        pending.remove(id)?.second?.complete(JSONObject(json))
    }
    @Synchronized fun event(json: String) {
        result?.complete(JSONObject(json))
    }
    @Synchronized fun retire(id: String) {
        for (key in pending.filterValues { it.first == id }.keys) pending.remove(key)?.second?.cancel()
        if (owner != id) return
        owner = null
        result?.cancel()
        result = null
        if (connected) publish(UUID.randomUUID().toString(), "cancel")
    }
    private suspend fun command(id: String, name: String): JSONObject {
        val key = UUID.randomUUID().toString()
        val response = CompletableDeferred<JSONObject>()
        synchronized(this) {
            check(connected && owner == id)
            pending[key] = id to response
            publish(key, name)
        }
        val json = try { withTimeoutOrNull(30_000) { response.await() } ?: throw PageFailure("failed") }
        finally { synchronized(this) { pending.remove(key) } }
        if (json.has("error")) throw PageFailure(json.text("error"))
        return json
    }
    suspend fun record(id: String, started: () -> Unit): String {
        val completion = CompletableDeferred<JSONObject>()
        synchronized(this) {
            if (owner != null) throw PageFailure("busy")
            owner = id
            result = completion
        }
        try {
            val status = command(id, "status")
            if (status.text("phase") != "ready" || !status.optBoolean("enabled")) {
                command(id, "setup")
                return ""
            }
            command(id, "start")
            started()
            val answer = completion.await()
            if (answer.text("type") != "finished") throw PageFailure(answer.text("code"))
            return answer.text("text")
        } finally {
            synchronized(this) { if (result === completion) retire(id) }
        }
    }
    suspend fun stop(id: String) { command(id, "stop") }
}

internal val LocalPageDictation = staticCompositionLocalOf<PageDictation?> { null }

internal data class DictationControl(val action: NessieBarAction, val error: String?, val active: Boolean)

@Composable
internal fun ChatDictationAction(session: PageSession, onTranscript: (String) -> Unit) {
    val control = rememberDictationControl(session, onTranscript) ?: return
    with(control.action) { NessieIconButton(icon, label, onClick, enabled = enabled) }
    control.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
}

@Composable
internal fun rememberDictationControl(session: PageSession, onTranscript: (String) -> Unit): DictationControl? {
    val recorder = LocalPageDictation.current ?: return null
    val owner = session.route.owner
    val answer by rememberUpdatedState(onTranscript)
    val scope = rememberCoroutineScope()
    var recording by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    DisposableEffect(owner) { onDispose { recorder.retire(owner) } }
    val t = session.copy
    val action = NessieBarAction(if (recording) NessieIconName.Stop else NessieIconName.Microphone,
        if (recording) t("Stop recording") else t("Dictate"), enabled = !busy) {
            if (busy) return@NessieBarAction
            busy = true
            error = null
            val wasRecording = recording
            scope.launch {
                try {
                    if (wasRecording) {
                        recorder.stop(owner)
                    } else {
                        val words = recorder.record(owner) { recording = true; busy = false }
                        if (session.active() && words.isNotBlank()) answer(words)
                    }
                } catch (cancel: CancellationException) { throw cancel }
                catch (failure: Exception) {
                    recorder.retire(owner)
                    error = t(when ((failure as? PageFailure)?.code) {
                        "permission" -> "Microphone access is off for Nessie. Turn it on in Settings to dictate."
                        "busy" -> "Dictation is busy. Try again in a moment."
                        "interrupted" -> "Recording was interrupted. Your draft is unchanged."
                        else -> "Recording could not start."
                    })
                } finally {
                    if (!wasRecording || error != null) { recording = false; busy = false }
                }
            }
        }
    return DictationControl(action, error, recording || busy)
}
