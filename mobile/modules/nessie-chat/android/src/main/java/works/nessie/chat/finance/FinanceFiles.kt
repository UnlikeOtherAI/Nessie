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
import kotlinx.coroutines.CompletableDeferred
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
        fun read(name: String, input: InputStream, csv: Boolean = false, payroll: Boolean = false): ReceiptSource {
            require(name.isNotBlank() && name.length <= 240)
            val limit = if (payroll) 262144 else if (csv) 512 * 1024 else RECEIPT_LIMIT
            val out = ByteArrayOutputStream()
            val buffer = ByteArray(16 * 1024)
            while (true) {
                val count = input.read(buffer)
                if (count == -1) break
                require(count <= limit - out.size())
                out.write(buffer, 0, count)
            }
            val data = out.toByteArray()
            if (payroll) {
                require(data.isNotEmpty() && name.length <= 120 && name.substringAfterLast('.').lowercase() in setOf("csv", "tsv", "xlsx"))
                return ReceiptSource(name, "application/octet-stream", data)
            }
            if (csv) {
                require(data.isNotEmpty() && name.endsWith(".csv", ignoreCase = true))
                return ReceiptSource(name, "text/csv", data)
            }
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
    var issuerTab by mutableStateOf<String?>(null)
    var logoTarget: String? = null
    var selection by mutableStateOf<ReceiptSource?>(null)
    var problem by mutableStateOf<String?>(null)
    var busy by mutableStateOf(false)
    var confirm by mutableStateOf<(() -> Unit)?>(null)
    var pick: () -> Unit = {}
    var pickPayroll: () -> Unit = {}
    var pickCsv: () -> Unit = {}
    var photograph: () -> Unit = {}
    var save: (String, String) -> Unit = { _, _ -> }
    var saveBytes: (String, ByteArray) -> Unit = { _, _ -> }
    var saveArtifact: (String, ArtifactRequest) -> Unit = { _, _ -> }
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
    var destination by remember { mutableStateOf<CompletableDeferred<Uri?>?>(null) }
    var photo by remember { mutableStateOf<File?>(null) }
    DisposableEffect(Unit) { onDispose { photo?.delete() } }
    fun select(csv: Boolean = false, payroll: Boolean = false, load: () -> ReceiptSource) {
        files.busy = true
        files.problem = null
        scope.launch {
            try {
                val result = withContext(Dispatchers.IO) { load() }
                if (session.active()) files.selection = result
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                files.problem = if (payroll) "payrollImport.readError" else if (csv) "bank.fileType" else "cash.receiptFile"
            } finally { files.busy = false }
        }
    }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null && session.active()) select { readReceipt(context, uri) }
    }
    val payroll = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null && session.active()) select(payroll = true) { readReceipt(context, uri, payroll = true) }
    }
    val csv = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null && session.active()) select(csv = true) { readReceipt(context, uri, csv = true) }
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
    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) {
        destination?.complete(it)
    }
    suspend fun writeFile(name: String, write: (java.io.OutputStream) -> Unit): Boolean {
        check(session.active())
        val result = CompletableDeferred<Uri?>()
        destination = result
        save.launch(name)
        val uri = result.await() ?: return false
        withContext(Dispatchers.IO) {
            check(uri.scheme == "content" && session.active())
            checkNotNull(resolver.openOutputStream(uri)).use(write)
        }
        return true
    }
    fun export(name: String, bytes: ByteArray) {
        if (files.busy || !session.active()) return
        files.busy = true
        files.problem = null
        scope.launch {
            try { writeFile(name) { it.write(bytes) } }
            catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { files.problem = "financeNativeActions.preparation.downloadFailed" }
            finally { destination = null; files.busy = false }
        }
    }
    fun download(path: String, name: String, request: ArtifactRequest? = null) {
        if (files.busy) return
        files.busy = true
        files.problem = null
        files.confirm = null
        scope.launch {
            try {
                val resolved = request?.artifact?.resolve(session)
                val limit = resolved?.second?.getLong("byteLength") ?: if (name.endsWith(".zip") ||
                    name.endsWith(".csv") || name.endsWith(".json")) Long.MAX_VALUE else RECEIPT_LIMIT.toLong()
                session.previewAttachment(resolved?.first ?: path, context.cacheDir, limit) { file ->
                    if (resolved != null) withContext(Dispatchers.IO) { FinanceArtifact.verify(file, resolved.second) }
                    check(session.active() && request?.current?.invoke() != false)
                    val written = writeFile(name) { output -> file.inputStream().use { it.copyTo(output) } }
                    if (written && request != null && request.current()) request.saved()
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: PageFailure) {
                files.problem = when (error.detail?.text("code")) {
                    "FINANCE_PAYROLL_CONFIRMATION_REQUIRED" -> {
                        files.confirm = { download(path, name) }
                        "cashReports.confirmPayrollDownload"
                    }
                    "FINANCE_PAYROLL_RECIPIENT_CHANGED" -> "cashReports.payrollRecipientChanged"
                    "FINANCE_NATIVE_APPROVAL_REQUIRED" -> "cashReports.payrollApproval"
                    else -> if (error.code == "HTTP_403") "financeNativeSummary.state.denied" else "cashReports.exportFailed"
                }
            } catch (_: Exception) {
                files.problem = "cashReports.exportFailed"
            } finally {
                destination = null
                files.busy = false
            }
        }
    }
    SideEffect {
        files.pickPayroll = {
            try {
                payroll.launch(arrayOf("text/csv", "text/tab-separated-values", "text/plain", "application/csv",
                    "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
            } catch (_: Exception) { files.problem = "payrollImport.readError" }
        }
        files.pickCsv = {
            try {
                csv.launch(arrayOf("text/csv", "text/plain", "application/csv", "application/vnd.ms-excel"))
            } catch (_: Exception) { files.problem = "bank.fileType" }
        }
        files.pick = {
            try {
                val types = if (files.logoTarget != null) arrayOf("image/jpeg", "image/png")
                    else arrayOf("image/jpeg", "image/png", "application/pdf", "application/xml", "text/xml")
                pick.launch(types)
            } catch (_: Exception) { files.problem = "cash.receiptFile" }
        }
        files.photograph = {
            if (context.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) capture()
            else permission.launch(Manifest.permission.CAMERA)
        }
        files.save = { path, name -> download(path, name) }
        files.saveBytes = ::export
        files.saveArtifact = { name, request -> if (request.current()) download("", name, request) }
    }
    CompositionLocalProvider(LocalFinanceFiles provides files, content = content)
}

private fun readReceipt(context: Context, uri: Uri, csv: Boolean = false, payroll: Boolean = false): ReceiptSource {
    require(uri.scheme == "content")
    val resolver = context.contentResolver
    val filename = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
        if (it.moveToFirst()) it.getString(0) else null
    }
    return requireNotNull(resolver.openInputStream(uri)).use { ReceiptSource.read(requireNotNull(filename), it, csv, payroll) }
}
