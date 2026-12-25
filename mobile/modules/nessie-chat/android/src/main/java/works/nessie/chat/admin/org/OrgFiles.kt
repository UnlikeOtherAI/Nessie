package works.nessie.chat

import android.content.ClipData
import android.content.Context
import android.content.Intent
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.FileProvider
import java.io.File
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

private const val FILE_LIMIT = 50L * 1024 * 1024

/** Fetches a file and hands it to an app that can show it. */
internal class OrgFileOpener(
    private val session: PageSession, private val context: Context, private val scope: CoroutineScope,
) {
    var running by mutableStateOf<String?>(null)
        private set
    var failed by mutableStateOf<String?>(null)
        private set

    /** [payload] is the body of a file the server only answers to a POST. */
    fun open(id: String, name: String, mime: String, path: String, payload: JSONObject? = null) {
        if (running != null) return
        running = id
        failed = null
        scope.launch {
            try {
                show(fetch(name, path, payload), name, mime)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                failed = id
            } finally {
                running = null
            }
        }
    }

    private suspend fun fetch(name: String, path: String, payload: JSONObject?): File {
        if (payload == null) return pageCacheFile(session.download(path, name), context.cacheDir)
        return session.previewAttachment(path, context.cacheDir, FILE_LIMIT, payload) { answered ->
            withContext(Dispatchers.IO) {
                val plain = File(name).name.takeUnless { it.isEmpty() || it == "." || it == ".." } ?: "file"
                answered.copyTo(File(context.cacheDir, plain), overwrite = true)
            }
        }
    }

    private fun show(file: File, name: String, mime: String) {
        if (!session.active()) return
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.FileSystemFileProvider", file)
        val type = mime.substringBefore(';').trim().ifEmpty { "application/octet-stream" }
        val intent = Intent(Intent.ACTION_VIEW).setDataAndType(uri, type)
        intent.clipData = ClipData.newRawUri(name, uri)
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        context.openSystemChooser(intent, name)
    }
}

@Composable
internal fun rememberOrgFileOpener(session: AdminSession): OrgFileOpener {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    return remember(session.page, context, scope) { OrgFileOpener(session.page, context, scope) }
}
