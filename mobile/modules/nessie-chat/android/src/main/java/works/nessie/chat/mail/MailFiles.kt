package works.nessie.chat

import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File

@Composable
internal fun rememberMailFileSaver(session: PageSession, actions: PageActions): (String, String) -> Unit {
    val resolver = LocalContext.current.contentResolver
    var source by remember(session.route.owner) { mutableStateOf<String?>(null) }
    val document = ActivityResultContracts.CreateDocument("application/octet-stream")
    val launcher = rememberLauncherForActivityResult(document) { uri ->
        val local = source
        source = null
        if (uri != null && local != null && session.active()) {
            actions.submit("save-file", session.copy("That file couldn’t be downloaded. Try again.")) {
                withContext(Dispatchers.IO) {
                    val path = requireNotNull(Uri.parse(local).path)
                    require(Uri.parse(local).scheme == "file")
                    File(path).inputStream().use { input ->
                        requireNotNull(resolver.openOutputStream(uri)).use { output -> input.copyTo(output) }
                    }
                }
            }
        }
    }
    return { path, name ->
        if (source == null) actions.submit("download", session.copy("That file couldn’t be downloaded. Try again.")) {
            source = session.download(path, name)
            try {
                launcher.launch(name)
            } catch (error: Exception) {
                source = null
                throw error
            }
        }
    }
}

@Composable
internal fun rememberMailFilePicker(
    session: PageSession, actions: PageActions, media: Boolean = false, onUploaded: (JSONObject) -> Unit,
): () -> Unit {
    val resolver = LocalContext.current.contentResolver
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        var label = session.copy("Files")
        if (uri != null && session.active()) actions.submitRecovering("upload", {
            session.mail("media.uploadFailed", label)
        }) {
            val (name, type) = withContext(Dispatchers.IO) {
                val filename = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
                    if (it.moveToFirst()) it.getString(0) else null
                }
                filename.orEmpty() to (resolver.getType(uri) ?: "application/octet-stream")
            }
            require(name.isNotBlank())
            label = name
            onUploaded(session.upload(uri.toString(), name, type).apply {
                if (text("filename").isEmpty()) put("filename", name)
            })
        }
    }
    return { launcher.launch(if (media) arrayOf("image/*", "video/*") else arrayOf("*/*")) }
}
