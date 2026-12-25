package works.nessie.chat

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import expo.modules.kotlin.Promise
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject
import works.nessie.ui.*
import java.util.UUID

internal enum class DictationRoute { Local, Team, Setup, Ask, Unavailable, Cancel }

internal fun dictationRoute(phase: String, enabled: Boolean, available: Boolean, chosen: Boolean) = when {
    !chosen && phase == "ready" && enabled -> DictationRoute.Local
    available && (chosen || phase == "ready") -> DictationRoute.Team
    available -> DictationRoute.Ask
    phase == "unsupported" || chosen -> DictationRoute.Unavailable
    else -> DictationRoute.Setup
}

/** A recording is bound to the composer which started it. Only a team recording
 * authorizes segment uploads, using its page grant and a fresh capture ID. */
internal class PageDictation(private val publish: (String, String) -> Unit) {
    private class TeamRecording(val key: String, val session: PageSession, val scope: CoroutineScope)
    private var team: TeamRecording? = null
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
        team = null
        result?.cancel()
        result = null
        if (connected) publish(UUID.randomUUID().toString(), "cancel")
    }
    fun transcribe(key: String, pcm: String, promise: Promise) {
        val capture = synchronized(this) { team?.takeIf { it.key == key } }
        if (capture == null || pcm.length !in 4..2_400_000) {
            promise.reject("ERR_DICTATION", "cancelled", null)
            return
        }
        capture.scope.launch(Dispatchers.Default) {
            try {
                check(synchronized(this@PageDictation) { team === capture })
                val body = JSONObject().put("audioBase64", pcm)
                    .put("idempotencyKey", UUID.randomUUID().toString())
                    .put("locale", capture.session.copy.locale.toLanguageTag())
                val response = capture.session.post("/api/v1/messaging/voice/transcriptions", body)
                check(synchronized(this@PageDictation) { team === capture })
                promise.resolve(response.getString("transcript"))
            } catch (cancel: CancellationException) { throw cancel }
            catch (_: Exception) { promise.reject("ERR_DICTATION", "transcription", null) }
        }.invokeOnCompletion { error ->
            if (error != null) promise.reject("ERR_DICTATION", "cancelled", null)
        }
    }

    private suspend fun command(id: String, name: String, capture: TeamRecording? = null): JSONObject {
        val key = capture?.key ?: UUID.randomUUID().toString()
        val response = CompletableDeferred<JSONObject>()
        synchronized(this) {
            check(connected && owner == id)
            if (capture != null) team = capture
            pending[key] = id to response
            publish(key, name)
        }
        val json = try { withTimeoutOrNull(30_000) { response.await() } ?: throw PageFailure("failed") }
        finally { synchronized(this) { pending.remove(key) } }
        if (json.has("error")) throw PageFailure(json.text("error"))
        return json
    }
    suspend fun record(
        session: PageSession, chosen: Boolean, choose: suspend (Boolean) -> DictationRoute,
        authorize: suspend () -> Unit, started: () -> Unit,
    ): String = coroutineScope {
        val id = session.route.owner
        val completion = CompletableDeferred<JSONObject>()
        synchronized(this@PageDictation) {
            if (owner != null) throw PageFailure("busy")
            owner = id
            result = completion
        }
        try {
            val status = if (chosen) null else command(id, "status")
            val phase = status?.text("phase").orEmpty()
            val enabled = status?.optBoolean("enabled") == true
            val available = if (phase == "ready" && enabled) false else try {
                session.get("/api/v1/messaging/voice/capability").optBoolean("available")
            } catch (cancel: CancellationException) { throw cancel }
            catch (_: Exception) {
                if (!chosen && phase !in setOf("ready", "unsupported")) false else throw PageFailure("offline")
            }
            if (!completion.isActive) throw CancellationException()
            val route = dictationRoute(phase, enabled, available, chosen)
            val selection = if (route == DictationRoute.Ask) choose(phase != "unsupported") else route
            // The permission activity pauses the host. Open the capture only
            // once it returns and this same composer owns the window again.
            if (selection == DictationRoute.Local || selection == DictationRoute.Team) {
                authorize()
                if (!completion.isActive || !session.active()) throw CancellationException()
            }
            when (selection) {
                DictationRoute.Local -> command(id, "start")
                DictationRoute.Team -> command(id, "startTeam",
                    TeamRecording(UUID.randomUUID().toString(), session, this))
                DictationRoute.Setup -> { command(id, "setup"); return@coroutineScope "" }
                DictationRoute.Cancel -> return@coroutineScope ""
                else -> throw PageFailure("unavailable")
            }
            started()
            val answer = completion.await()
            if (answer.text("type") != "finished") throw PageFailure(answer.text("code"))
            val words = answer.text("text")
            if (words.isBlank()) throw PageFailure("empty")
            words
        } finally {
            synchronized(this@PageDictation) { if (result === completion) retire(id) }
        }
    }
    suspend fun stop(id: String) { command(id, "stop") }
}

internal val LocalPageDictation = staticCompositionLocalOf<PageDictation?> { null }

internal data class DictationControl(val action: NessieBarAction, val error: String?, val active: Boolean,
    val recording: Boolean, val busy: Boolean, val permissionDenied: Boolean, val cancel: NessieBarAction?)

@Composable
internal fun DictationFeedback(control: DictationControl, copy: PageCopy) {
    if (control.busy) NessieSpinner(label = copy("Loading…"))
    else if (control.recording) {
        val start = remember { android.os.SystemClock.elapsedRealtime() }
        var seconds by remember { mutableLongStateOf(0) }
        LaunchedEffect(start) {
            while (true) {
                delay(1_000)
                seconds = (android.os.SystemClock.elapsedRealtime() - start) / 1_000
            }
        }
        NessieText(String.format(copy.locale, "%d:%02d", seconds / 60, seconds % 60),
            role = NessieTextRole.Mono)
    }
    control.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    if (control.permissionDenied) {
        val context = LocalContext.current
        PageButton(copy("Open Settings")) {
            val settings = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.fromParts("package", context.packageName, null)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            try { context.startActivity(settings) } catch (_: android.content.ActivityNotFoundException) { }
        }
    }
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
    var permissionDenied by remember(owner) { mutableStateOf(false) }
    var teamChosen by remember(owner) { mutableStateOf(false) }
    var question by remember(owner) { mutableStateOf<CompletableDeferred<DictationRoute>?>(null) }
    var canSetUp by remember(owner) { mutableStateOf(false) }
    var dictating by remember(owner) { mutableStateOf<Job?>(null) }
    val presented = LocalPagePresented.current
    val focused by rememberUpdatedState(pageCanAcknowledge())
    var permission by remember(owner) { mutableStateOf<CompletableDeferred<Boolean>?>(null) }
    val microphone = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        permission?.complete(it)
    }
    suspend fun authorize() {
        val result = CompletableDeferred<Boolean>()
        permission = result
        try {
            microphone.launch(Manifest.permission.RECORD_AUDIO)
            if (!result.await()) throw PageFailure("permission")
            withTimeoutOrNull(3_000) { snapshotFlow { focused }.first { it } }
                ?: throw PageFailure("interrupted")
        } finally {
            if (permission === result) permission = null
        }
    }
    DisposableEffect(owner, session.route.revision, presented) {
        onDispose {
            permission?.cancel()
            question?.complete(DictationRoute.Cancel)
            recorder.retire(owner)
        }
    }
    val t = session.copy
    question?.let { choice ->
        val dismiss: () -> Unit = { choice.complete(DictationRoute.Cancel) }
        NessieSheet(t("Dictate"), true, dismiss) {
            PageNote(t("Your team’s voice model sends the audio to your team’s speech service."))
            PageButton(t("Use team voice model")) { choice.complete(DictationRoute.Team) }
            if (canSetUp) PageButton(t("Set up dictation")) { choice.complete(DictationRoute.Setup) }
            PageButton(t("Cancel"), onClick = dismiss)
        }
    }
    val action = NessieBarAction(if (recording) NessieIconName.Stop else NessieIconName.Microphone,
        if (recording) t("Stop recording") else t("Dictate"), enabled = !busy) {
            if (busy) return@NessieBarAction
            busy = true
            error = null
            permissionDenied = false
            val wasRecording = recording
            val job = scope.launch {
                try {
                    if (wasRecording) {
                        recorder.stop(owner)
                    } else {
                        val words = recorder.record(session, teamChosen, choose = { setup ->
                            canSetUp = setup
                            val choice = CompletableDeferred<DictationRoute>()
                            question = choice
                            try { choice.await().also { teamChosen = it == DictationRoute.Team } }
                            finally { question = null }
                        }, authorize = { authorize() }) { recording = true; busy = false }
                        if (session.active() && words.isNotBlank()) answer(words)
                    }
                } catch (cancel: CancellationException) { throw cancel }
                catch (failure: Exception) {
                    recorder.retire(owner)
                    val code = (failure as? PageFailure)?.code
                    permissionDenied = code == "permission"
                    error = t(when (code) {
                        "permission" -> "Microphone access is off for Nessie. Turn it on in Settings to dictate."
                        "unavailable" -> "Voice dictation is not set up for this team yet."
                        "empty" -> "No audio was captured. Check microphone permission and try again."
                        "offline" -> "You’re offline. Voice dictation needs a connection here. Your draft is unchanged."
                        "failed" -> "Voice transcription failed. Your draft is unchanged."
                        "busy" -> "Dictation is busy. Try again in a moment."
                        "interrupted" -> "Recording was interrupted. Your draft is unchanged."
                        else -> "Recording could not start."
                    })
                } finally {
                    if (!wasRecording || error != null) { recording = false; busy = false }
                }
            }
            if (!wasRecording) dictating = job
        }
    // Stops without a transcript, whether it is still asking, recording or writing the words out.
    val cancel = if (recording || busy) NessieBarAction(NessieIconName.Close, t("Cancel voice recording")) {
        permission?.cancel()
        question?.complete(DictationRoute.Cancel)
        recorder.retire(owner)
        dictating?.cancel()
        recording = false
        busy = false
    } else null
    return DictationControl(action, error, recording || busy, recording, busy, permissionDenied, cancel)
}
