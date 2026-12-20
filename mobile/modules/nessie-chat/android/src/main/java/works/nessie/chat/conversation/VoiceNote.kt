package works.nessie.chat

import android.Manifest
import android.content.Context
import android.media.MediaRecorder
import android.net.Uri
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.findViewTreeLifecycleOwner
import works.nessie.ui.*
import java.io.File

private class VoiceNote(private val context: Context) {
    private var recorder: MediaRecorder? = null
    private var output: File? = null

    @Suppress("DEPRECATION")
    fun start() {
        check(recorder == null)
        val file = File.createTempFile("voice-", ".m4a", context.cacheDir)
        output = file
        val next = if (Build.VERSION.SDK_INT >= 31) MediaRecorder(context) else MediaRecorder()
        recorder = next
        next.setAudioSource(MediaRecorder.AudioSource.MIC)
        next.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
        next.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
        next.setAudioSamplingRate(44100)
        next.setAudioChannels(1)
        next.setOutputFile(file.absolutePath)
        next.prepare()
        next.start()
    }

    fun stop(): File {
        val file = checkNotNull(output)
        val active = checkNotNull(recorder)
        active.stop()
        active.release()
        recorder = null
        check(file.length() > 0)
        output = null
        return file
    }

    fun discard() {
        recorder?.let { runCatching { it.release() } }
        recorder = null
        output?.delete()
        output = null
    }
}

@Composable
internal fun VoiceNoteSheet(session: PageSession, draft: ConversationDraft, close: () -> Unit) {
    val t = session.copy
    val context = LocalContext.current
    val view = LocalView.current
    val note = remember { VoiceNote(context.applicationContext) }
    val actions = rememberActions()
    var problem by remember { mutableStateOf<String?>(null) }
    var recording by remember { mutableStateOf(false) }
    val request = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { allowed ->
        if (!allowed) problem = t("Microphone access is required to record.")
        else if (session.active()) {
            try {
                note.start()
                recording = true
                problem = null
            } catch (_: Exception) {
                note.discard()
                problem = t("Recording could not start.")
            }
        }
    }
    fun record() = request.launch(Manifest.permission.RECORD_AUDIO)
    LaunchedEffect(Unit) { record() }
    DisposableEffect(view, note) {
        val lifecycle = view.findViewTreeLifecycleOwner()?.lifecycle
        val observer = LifecycleEventObserver { _, event ->
            if (recording && event == Lifecycle.Event.ON_STOP) {
                note.discard()
                recording = false
                problem = t("Recording was interrupted. Your draft is unchanged.")
            }
        }
        lifecycle?.addObserver(observer)
        onDispose { lifecycle?.removeObserver(observer); note.discard() }
    }
    NessieSheet(t("Record voice message"), true, { if (actions.busy == null) close() }) {
        val failure = problem ?: actions.error
        if (failure != null) NessieErrorState(failure, onRetry = { record() })
        if (recording) NessieButton(t("Stop recording"), {
            actions.submit("voice-note", t("Recording was interrupted. Your draft is unchanged.")) {
                recording = false
                val file = try { note.stop() } catch (error: Exception) { note.discard(); throw error }
                try {
                    val uploaded = session.upload(Uri.fromFile(file).toString(), "voice.m4a", "audio/mp4")
                    check(uploaded.id.isNotBlank() && session.active())
                    draft.files = draft.files + uploaded.put("filename", "voice.m4a")
                    draft.save()
                    close()
                } finally { file.delete() }
            }
        }, icon = NessieIconName.Stop, destructive = true)
        if (actions.busy != null) NessieSpinner(label = t("Loading…"))
        NessieButton(t("Cancel"), close, enabled = actions.busy == null)
    }
}
