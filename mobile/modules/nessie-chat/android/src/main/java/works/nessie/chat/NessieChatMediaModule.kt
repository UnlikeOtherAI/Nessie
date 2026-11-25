package works.nessie.chat

import android.Manifest
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.MediaRecorder
import android.net.Uri
import android.os.Build
import android.os.PersistableBundle
import android.provider.MediaStore
import android.provider.OpenableColumns
import androidx.core.content.FileProvider
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.net.URLConnection
import java.util.UUID
import kotlinx.coroutines.launch

class NessieChatMediaModule : Module() {
    private data class Recording(val owner: String, val recorder: MediaRecorder, val file: File)
    private var recording: Recording? = null
    private val finished = mutableMapOf<String, Pair<String, File>>()
    private var picker: Promise? = null
    private val pickerRequest = 38421
    private var previewGrant: Uri? = null
    private val previewRequest = 38422
    private val recordingFolder = "nessie-chat-recordings"

    override fun definition() = ModuleDefinition {
        Name("NessieChatMedia")
        OnCreate {
            appContext.reactContext?.let { context ->
                File(context.cacheDir, recordingFolder).listFiles()?.forEach { it.delete() }
            }
        }
        Function("newId") { UUID.randomUUID().toString() }
        AsyncFunction("copy") { text: String ->
            val context = requireNotNull(appContext.reactContext)
            val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            val clip = ClipData.newPlainText(null, text)
            if (Build.VERSION.SDK_INT >= 24) {
                clip.description.extras = PersistableBundle().apply {
                    putBoolean("android.content.extra.IS_SENSITIVE", true)
                }
            }
            clipboard.setPrimaryClip(clip)
        }.runOnQueue(Queues.MAIN)
        AsyncFunction("pick") { photosAndVideos: Boolean, promise: Promise ->
            check(picker == null)
            val activity = requireNotNull(appContext.currentActivity)
            val intent = if (photosAndVideos && Build.VERSION.SDK_INT >= 33) Intent(MediaStore.ACTION_PICK_IMAGES)
            else Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                type = "*/*"
                if (photosAndVideos) putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("image/*", "video/*"))
            }
            picker = promise
            try {
                @Suppress("DEPRECATION")
                activity.startActivityForResult(intent, pickerRequest)
            } catch (error: Exception) {
                picker = null
                promise.reject("chat_picker_unavailable", "Could not open the file picker", error)
            }
        }.runOnQueue(Queues.MAIN)
        OnActivityResult { _, result ->
            if (result.requestCode == previewRequest) closePreview()
            if (result.requestCode == pickerRequest) {
                val pending = picker
                picker = null
                val uri = result.data?.data
                if (result.resultCode == Activity.RESULT_OK && uri?.scheme == "content") {
                    val context = appContext.reactContext
                    if (context == null) pending?.resolve(null)
                    else appContext.backgroundCoroutineScope.launch {
                        runCatching { describe(context, uri) }.fold(
                            onSuccess = { pending?.resolve(it) },
                            onFailure = { pending?.reject("chat_picker_read_failed", "Could not read the selected file", it) },
                        )
                    }
                } else pending?.resolve(null)
            }
        }
        AsyncFunction("openPreview") { uri: String, mimeType: String ->
            openPreview(uri, mimeType)
        }.runOnQueue(Queues.MAIN)
        AsyncFunction("startRecording") { owner: String -> startRecording(owner) }.runOnQueue(Queues.MAIN)
        AsyncFunction("stopRecording") { owner: String -> stopRecording(owner) }.runOnQueue(Queues.MAIN)
        AsyncFunction("discardRecording") { owner: String, uri: String? ->
            if (recording?.owner == owner && uri == null) cancelRecording()
            if (uri != null && finished[uri]?.first == owner) finished.remove(uri)?.second?.delete()
        }.runOnQueue(Queues.MAIN)
        OnActivityEntersBackground { cancelRecording() }
        OnDestroy {
            picker?.resolve(null)
            picker = null
            closePreview()
            cancelRecording()
            finished.values.forEach { it.second.delete() }
            finished.clear()
        }
    }

    private fun openPreview(fileUri: String, requestedMime: String): Boolean {
        val activity = appContext.currentActivity ?: return false
        if (previewGrant != null || !activity.hasWindowFocus()) return false
        val parsed = Uri.parse(fileUri)
        val path = parsed.path ?: return false
        if (parsed.scheme != "file" || !parsed.authority.isNullOrEmpty() || parsed.query != null || parsed.fragment != null) return false
        val file = File(path).canonicalFile
        if (file.parentFile != activity.cacheDir.canonicalFile || !file.isFile
            || !file.name.matches(Regex("chat--?[0-9]+\\.[A-Za-z0-9]{1,12}"))) return false
        val mime = requestedMime.takeIf { it.matches(Regex("[A-Za-z0-9!#$&^_.+-]+/[A-Za-z0-9!#$&^_.+-]+")) }
            ?: URLConnection.guessContentTypeFromName(file.name) ?: "application/octet-stream"
        val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.FileSystemFileProvider", file)
        val intent = Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime.lowercase()).apply {
            clipData = ClipData.newRawUri(null, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        previewGrant = uri
        return try {
            @Suppress("DEPRECATION")
            activity.startActivityForResult(intent, previewRequest)
            true
        } catch (_: ActivityNotFoundException) {
            closePreview()
            false
        } catch (_: SecurityException) {
            closePreview()
            false
        }
    }

    private fun closePreview() {
        val uri = previewGrant ?: return
        previewGrant = null
        appContext.reactContext?.revokeUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }

    private fun describe(context: Context, uri: Uri): Map<String, String> {
        val resolver = context.contentResolver
        val name = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) cursor.getString(0) else null
        }
        return mapOf(
            "uri" to uri.toString(),
            "name" to (name?.substringAfterLast('/')?.substringAfterLast('\\')?.takeIf(String::isNotBlank) ?: "attachment"),
            "mimeType" to (resolver.getType(uri) ?: "application/octet-stream"),
        )
    }

    private fun startRecording(owner: String) {
        check(recording == null)
        val activity = requireNotNull(appContext.currentActivity)
        check(activity.hasWindowFocus())
        check(activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED)
        val directory = File(activity.cacheDir, recordingFolder).apply { mkdirs() }
        val file = File.createTempFile("voice-", ".m4a", directory)
        val recorder = try {
            @Suppress("DEPRECATION")
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) MediaRecorder(activity) else MediaRecorder()
        } catch (error: Exception) {
            file.delete()
            throw error
        }
        try {
            recorder.setAudioSource(MediaRecorder.AudioSource.MIC)
            recorder.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            recorder.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            recorder.setAudioChannels(1)
            recorder.setAudioSamplingRate(44100)
            recorder.setOutputFile(file.absolutePath)
            recorder.prepare()
            recorder.start()
            recording = Recording(owner, recorder, file)
        } catch (error: Exception) {
            recorder.release()
            file.delete()
            throw error
        }
    }

    private fun stopRecording(owner: String): Map<String, String>? {
        val session = recording?.takeIf { it.owner == owner } ?: return null
        recording = null
        val finalized = runCatching { session.recorder.stop() }.isSuccess
        session.recorder.release()
        if (!finalized || session.file.length() == 0L) {
            session.file.delete()
            return null
        }
        val uri = Uri.fromFile(session.file).toString()
        finished[uri] = owner to session.file
        return mapOf("uri" to uri, "name" to "voice.m4a", "mimeType" to "audio/mp4")
    }

    private fun cancelRecording() {
        val session = recording ?: return
        recording = null
        runCatching { session.recorder.stop() }
        session.recorder.release()
        session.file.delete()
    }
}
