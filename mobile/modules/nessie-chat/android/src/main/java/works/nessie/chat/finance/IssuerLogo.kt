package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import works.nessie.ui.*
import java.io.File

private const val LOGO_LIMIT = 2L * 1024L * 1024L
private const val LOGO_PATH = "$FINANCE_API/native/issuer/logo"

private fun logoFailure(error: Exception): String {
    if (error is DraftStateError) return error.state
    if (error !is PageFailure) return "unavailable"
    if (error.code == "HTTP_403") return "denied"
    if (error.code == "HTTP_413") return "too_large"
    return when (error.detail?.text("code")) {
        "FINANCE_LOGO_TOO_LARGE", "STORAGE_QUOTA_EXCEEDED" -> "too_large"
        "FINANCE_LOGO_UNSUPPORTED_FORMAT" -> "unsupported_format"
        "FINANCE_LOGO_INVALID_DIMENSIONS" -> "invalid_dimensions"
        "FINANCE_LOGO_CORRUPT_IMAGE" -> "corrupt_image"
        else -> "unavailable"
    }
}

private fun checkLogo(source: ReceiptSource, logo: JSONObject) {
    if (!financeId(logo.text("attachmentId")) || source.bytes.size > LOGO_LIMIT ||
        source.bytes.size != logo.optInt("byteLength") || FinanceCommitment.sha256(source.bytes) != logo.text("sha256") ||
        source.mime !in listOf("image/jpeg", "image/png") || source.mime != logo.text("mimeType") ||
        logo.optInt("width") !in 16..4096 || logo.optInt("height") !in 16..4096) throw DraftStateError("corrupt_image")
}

private suspend fun IssuerRead.uploadLogo(source: ReceiptSource, cache: File, current: () -> Boolean) = withContext(Dispatchers.IO) {
    if (source.bytes.size > LOGO_LIMIT) throw DraftStateError("too_large")
    if (source.mime !in listOf("image/png", "image/jpeg")) throw DraftStateError("unsupported_format")
    val name = if (source.mime == "image/png") "invoice-logo.png" else "invoice-logo.jpg"
    val file = File.createTempFile("issuer-", ".tmp", cache)
    try {
        file.writeBytes(source.bytes)
        check(current() && admin)
        val result = session.upload(Uri.fromFile(file).toString(), name, source.mime, books.entities.path(LOGO_PATH), LOGO_LIMIT)
        checkLogo(source, result)
        result
    } finally { file.delete() }
}

@Composable
internal fun IssuerLogo(read: IssuerRead, journal: IssuerJournal, current: () -> Boolean) {
    val session = read.session
    val cache = LocalContext.current.cacheDir
    val files = LocalFinanceFiles.current
    val scope = rememberCoroutineScope()
    var uploading by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf("") }
    val logo = journal.form.optJSONObject("logo")
    NessieSection(title = session.issuer("appearance.logoTitle")) {
        NessieNotice(session.issuer("appearance.logoHint"))
        if (logo == null) NessieNotice(session.issuer("appearance.noLogo"))
        else {
            if (read.view) key(read.target, logo.text("attachmentId"), logo.text("sha256")) {
                IssuerLogoPreview(read, logo, current, cache)
            }
            NessieNotice(session.issuer("appearance.logoMeta", "width" to logo.optInt("width"), "height" to logo.optInt("height"),
                "kb" to (logo.optInt("byteLength") + 1023) / 1024))
        }
        if (read.admin) {
            val enabled = !uploading && journal.editable && !files.busy
            NessieButton(session.issuer(if (logo == null) "appearance.uploadLogo" else "appearance.replaceLogo"), {
                files.logoTarget = read.target
                files.selection = null
                files.pick()
            }, enabled = enabled)
            if (logo != null) NessieButton(session.issuer("appearance.removeLogo"), {
                journal.change(read, mapOf("logo" to JSONObject.NULL))
                problem = ""
            }, enabled = enabled)
            val selected = files.selection
            if (selected != null && files.logoTarget == read.target) {
                NessieButton(session.issuer("appearance.uploadLogo") + " · " + selected.name, {
                    if (current() && enabled) {
                        uploading = true
                        problem = ""
                        scope.launch {
                            try {
                                val result = read.uploadLogo(selected, cache, current)
                                if (current() && journal.editable) {
                                    journal.change(read, mapOf("logo" to result))
                                    files.selection = null
                                }
                            } catch (cancelled: CancellationException) { throw cancelled }
                            catch (error: Exception) { problem = logoFailure(error) }
                            finally { uploading = false }
                        }
                    }
                }, variant = NessieButtonVariant.Primary, enabled = enabled)
                NessieButton(session.issuer("remove"), { files.selection = null }, enabled = enabled)
            }
        }
        if (uploading) NessieSpinner(label = session.issuer("loading"))
        if (files.problem == "cash.receiptFile") NessieNotice(session.issuer("appearance.logoErrors.unsupported_format"))
        if (problem.isNotEmpty()) NessieNotice(session.issuer("appearance.logoErrors.$problem"))
    }
}

/** A preview can fail independently of choosing or uploading a replacement. */
@Composable
private fun IssuerLogoPreview(read: IssuerRead, logo: JSONObject, current: () -> Boolean, cache: File) {
    val session = read.session
    var attempt by remember { mutableIntStateOf(0) }
    var failed by remember(attempt) { mutableStateOf(false) }
    var image by remember { mutableStateOf<ReceiptSource?>(null) }
    LaunchedEffect(attempt) {
        val id = logo.text("attachmentId")
        if (!financeId(id) || !current()) {
            failed = true
            return@LaunchedEffect
        }
        try {
            val path = read.books.entities.path("$LOGO_PATH/$id")
            val file = session.previewAttachment(path, cache, LOGO_LIMIT) { source ->
                withContext(Dispatchers.IO) {
                    val result = source.inputStream().use { ReceiptSource.read(session.issuer("appearance.logoAlt"), it) }
                    checkLogo(result, logo)
                    result
                }
            }
            if (current()) image = file
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { if (current()) failed = true }
    }
    val preview = image
    when {
        preview != null -> FinanceOriginalPreview(session, preview)
        failed -> NessieErrorState(session.issuer("appearance.logoUnavailable"),
            layout = NessieStateLayout.Inline, onRetry = { attempt++ })
        else -> NessieSpinner(label = session.issuer("appearance.logoLoading"))
    }
}
