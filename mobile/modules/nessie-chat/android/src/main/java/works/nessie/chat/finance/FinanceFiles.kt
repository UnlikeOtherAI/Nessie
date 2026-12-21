package works.nessie.chat

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.FileProvider
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.io.InputStream
import java.io.ByteArrayOutputStream

internal const val RECEIPT_LIMIT = 10 * 1024 * 1024
internal class ReceiptSource(val name: String, val mime: String, val bytes: ByteArray) {
    fun wire(): JSONObject = JSONObject().put("filename", name).put("mime", mime)
        .put("original", Base64.encodeToString(bytes, Base64.NO_WRAP))

    companion object {
        fun read(name: String, input: InputStream): ReceiptSource {
            require(name.isNotBlank() && name.length <= 240)
            val out = ByteArrayOutputStream()
            val buffer = ByteArray(16 * 1024)
            while (true) {
                val count = input.read(buffer)
                if (count == -1) break
                require(count <= RECEIPT_LIMIT - out.size())
                out.write(buffer, 0, count)
            }
            val data = out.toByteArray()
            fun starts(vararg values: Int) = values.indices.all { i ->
                i < data.size && (data[i].toInt() and 255) == values[i]
            }
            val mime = when {
                starts(37, 80, 68, 70, 45) -> "application/pdf"
                starts(255, 216, 255) -> "image/jpeg"
                starts(137, 80, 78, 71, 13, 10, 26, 10) -> "image/png"
                name.endsWith(".xml", ignoreCase = true) && data.firstOrNull {
                    (it.toInt() and 255) !in xmlWhitespace
                }?.toInt() == 60 -> "application/xml"
                else -> error("receiptFile")
            }
            return ReceiptSource(name, mime, data)
        }

        private val xmlWhitespace = setOf(239, 187, 191, 254, 255, 0, 9, 10, 13, 32)
    }
}

internal class FinanceFiles {
    var selection by mutableStateOf<ReceiptSource?>(null)
    var problem by mutableStateOf<String?>(null)
    var busy by mutableStateOf(false)
    var pick: () -> Unit = {}
    var photograph: () -> Unit = {}
    var save: (String, String) -> Unit = { _, _ -> }
}

internal val LocalFinanceFiles = staticCompositionLocalOf<FinanceFiles> { error("No Finance host") }

/** The system picker temporarily covers the app. Keep the launchers above the visibility
 * boundary and never retain a selected file across a team or address change. */
@Composable
internal fun FinanceFileHost(session: PageSession, content: @Composable () -> Unit) {
    val context = LocalContext.current
    val resolver = context.contentResolver
    val scope = rememberCoroutineScope()
    val files = remember { FinanceFiles() }
    var destination by remember { mutableStateOf<String?>(null) }
    var photo by remember { mutableStateOf<File?>(null) }
    DisposableEffect(Unit) { onDispose { photo?.delete() } }
    fun select(load: () -> ReceiptSource) {
        files.busy = true
        files.problem = null
        scope.launch {
            try {
                val result = withContext(Dispatchers.IO) { load() }
                if (session.active()) files.selection = result
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                files.problem = "cash.receiptFile"
            } finally { files.busy = false }
        }
    }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null && session.active()) select { readReceipt(context, uri) }
    }
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { captured ->
        val file = photo
        photo = null
        if (file != null && captured && session.active()) select {
            try { file.inputStream().use { ReceiptSource.read("receipt.jpg", it) } }
            finally { file.delete() }
        } else file?.delete()
    }
    fun capture() {
        if (!session.active()) return
        try {
            val folder = File(context.cacheDir, "finance-camera")
            check(folder.isDirectory || folder.mkdirs())
            val file = File.createTempFile("expense-", ".jpg", folder)
            photo = file
            camera.launch(FileProvider.getUriForFile(context, context.packageName + ".FileSystemFileProvider", file))
        } catch (_: Exception) {
            photo?.delete()
            photo = null
            files.problem = "cash.receiptFile"
        }
    }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        if (it) capture() else files.problem = "cash.receiptFile"
    }
    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { uri ->
        val path = destination
        destination = null
        if (path != null && uri != null && session.active()) {
            files.busy = true
            files.problem = null
            scope.launch {
                try {
                    session.previewAttachment(path, context.cacheDir, RECEIPT_LIMIT.toLong()) { file ->
                        withContext(Dispatchers.IO) {
                            check(session.active())
                            file.inputStream().use { input ->
                                checkNotNull(resolver.openOutputStream(uri)).use { input.copyTo(it) }
                            }
                        }
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    files.problem = "cash.unavailable"
                } finally { files.busy = false }
            }
        }
    }
    SideEffect {
        files.pick = {
            try {
                pick.launch(arrayOf("image/jpeg", "image/png", "application/pdf", "application/xml", "text/xml"))
            } catch (_: Exception) { files.problem = "cash.receiptFile" }
        }
        files.photograph = {
            if (context.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) capture()
            else permission.launch(Manifest.permission.CAMERA)
        }
        files.save = { path, name ->
            if (destination == null && !files.busy) {
                destination = path
                try { save.launch(name) }
                catch (_: Exception) { destination = null; files.problem = "cash.unavailable" }
            }
        }
    }
    CompositionLocalProvider(LocalFinanceFiles provides files, content = content)
}

private fun readReceipt(context: Context, uri: Uri): ReceiptSource {
    require(uri.scheme == "content")
    val resolver = context.contentResolver
    val filename = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
        if (it.moveToFirst()) it.getString(0) else null
    }
    return requireNotNull(resolver.openInputStream(uri)).use { ReceiptSource.read(requireNotNull(filename), it) }
}
