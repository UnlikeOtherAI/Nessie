package works.nessie.chat

import android.content.ClipData
import android.content.ContentResolver
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.ImageDecoder
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.Build
import android.os.ParcelFileDescriptor
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.FileProvider
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.util.Locale
import works.nessie.ui.*

internal enum class PreviewKind { Image, Pdf, Text, Word, Slides, Workbook }

private val imageTypes = setOf("image/png", "image/jpeg", "image/jpg", "image/gif", "image/webp", "image/bmp")

internal fun attachmentPreviewKind(mime: String, name: String): PreviewKind? {
    val type = mime.substringBefore(';').trim().lowercase(Locale.ROOT)
    return when {
        type == "application/pdf" -> PreviewKind.Pdf
        type in imageTypes -> PreviewKind.Image
        type in setOf("text/plain", "text/csv", "text/markdown", "text/tab-separated-values") -> PreviewKind.Text
        type == "application/vnd.openxmlformats-officedocument.wordprocessingml.document" -> PreviewKind.Word
        type == "application/vnd.openxmlformats-officedocument.presentationml.presentation" -> PreviewKind.Slides
        type == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" -> PreviewKind.Workbook
        type.isNotEmpty() && type != "application/octet-stream" -> null
        else -> when (name.substringAfterLast('.', "").lowercase(Locale.ROOT)) {
            "pdf" -> PreviewKind.Pdf
            "txt", "md", "csv", "tsv" -> PreviewKind.Text
            "docx" -> PreviewKind.Word
            "pptx" -> PreviewKind.Slides
            "xlsx" -> PreviewKind.Workbook
            "png", "jpg", "jpeg", "gif", "webp", "bmp" -> PreviewKind.Image
            else -> null
        }
    }
}

internal fun attachmentSize(context: android.content.Context, copy: PageCopy, bytes: Long): String {
    val config = android.content.res.Configuration(context.resources.configuration).apply { setLocale(copy.locale) }
    return android.text.format.Formatter.formatFileSize(context.createConfigurationContext(config), bytes)
}

internal fun JSONObject.attachmentContentType(): String =
    text("contentType").ifEmpty { text("mimeType").ifEmpty { text("mime") } }

private const val previewByteLimit = 32L * 1024 * 1024
private const val previewPixelLimit = 8L * 1024 * 1024
private const val pdfEdge = 2048
private val previewDecoding = Mutex()

internal fun attachmentSampling(width: Int, height: Int): Int {
    require(width > 0 && height > 0)
    var sampling = 1
    while (((width.toLong() + sampling - 1) / sampling) *
        ((height.toLong() + sampling - 1) / sampling) > previewPixelLimit) {
        sampling *= 2
    }
    return sampling
}

internal fun reviewableImage(width: Int, height: Int, heapBytes: Long): Boolean =
    width > 0 && height > 0 && width.toLong() * height <= minOf(24L * 1024 * 1024, heapBytes / 12)

@androidx.annotation.RequiresApi(Build.VERSION_CODES.P)
private class PreviewImageHeader(private val fullResolution: Boolean) : ImageDecoder.OnHeaderDecodedListener {
    override fun onHeaderDecoded(decoder: ImageDecoder, info: ImageDecoder.ImageInfo, source: ImageDecoder.Source) {
        val size = info.size
        val sample = if (fullResolution) {
            check(reviewableImage(size.width, size.height, Runtime.getRuntime().maxMemory()))
            1
        } else attachmentSampling(size.width, size.height)
        decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        decoder.setTargetSampleSize(sample)
    }
}

private fun decodeAttachment(file: File, fullResolution: Boolean): Bitmap {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        return ImageDecoder.decodeBitmap(ImageDecoder.createSource(file), PreviewImageHeader(fullResolution))
    }
    // Older decoders cannot guarantee that a partially decoded image is rejected.
    check(!fullResolution)
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.path, bounds)
    val options = BitmapFactory.Options().apply {
        inSampleSize = attachmentSampling(bounds.outWidth, bounds.outHeight)
    }
    return checkNotNull(BitmapFactory.decodeFile(file.path, options))
}

/** A picture from the phone, in whatever format it was taken. */
internal suspend fun decodePicture(resolver: ContentResolver, uri: Uri): Bitmap = withContext(Dispatchers.IO) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) error("Picture format not supported")
    ImageDecoder.decodeBitmap(ImageDecoder.createSource(resolver, uri), PreviewImageHeader(false))
}

internal suspend fun PageSession.attachmentImage(path: String, cache: File): Bitmap =
    previewAttachment(path, cache, previewByteLimit) { file ->
        previewDecoding.withLock { withContext(Dispatchers.IO) { decodeAttachment(file, false) } }
    }

/** A bounded, offline preview for originals selected through the system file picker. */
@Composable
internal fun FinanceOriginalPreview(session: PageSession, source: ReceiptSource) {
    val cache = LocalContext.current.cacheDir
    key(source) {
        var page by remember { mutableIntStateOf(1) }
        var retry by remember { mutableIntStateOf(0) }
        var failure by remember(page, retry) { mutableStateOf(false) }
        var rendered by remember(page, retry) { mutableStateOf<RenderedAttachment?>(null) }
        LaunchedEffect(page, retry) {
            try {
                rendered = previewDecoding.withLock {
                    withContext(Dispatchers.IO) {
                        val file = File.createTempFile("receipt-", ".tmp", cache)
                        try {
                            file.writeBytes(source.bytes)
                            if (source.mime == "application/pdf") renderPdfPage(file, page)
                            else RenderedAttachment(decodeAttachment(file, false))
                        } finally { file.delete() }
                    }
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) { failure = true }
        }
        val result = rendered
        NessieAttachmentPreview(source.name, result?.image,
            session.finance("cash.loading"), Modifier.fillMaxWidth().aspectRatio(1f),
            error = session.finance("cash.receiptFile").takeIf { failure }, onRetry = { retry++ },
            page = page, pageCount = result?.pages ?: 1, onPageChange = { page = it })
    }
}

private class RenderedAttachment(bitmap: Bitmap, val pages: Int = 1) {
    val image = bitmap.asImageBitmap()
}

private fun renderPdfPage(file: File, number: Int): RenderedAttachment {
    val input = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
    val renderer = try { PdfRenderer(input) } catch (error: Exception) { input.close(); throw error }
    renderer.use { pdf ->
        pdf.openPage(number - 1).use { page ->
            val largest = maxOf(page.width, page.height)
            require(largest > 0)
            val width = (page.width.toLong() * pdfEdge / largest).toInt().coerceAtLeast(1)
            val height = (page.height.toLong() * pdfEdge / largest).toInt().coerceAtLeast(1)
            val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
            bitmap.eraseColor(Color.WHITE)
            page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
            return RenderedAttachment(bitmap, pdf.pageCount)
        }
    }
}

@Composable
internal fun ScopedAttachmentPreview(
    session: PageSession, name: String, path: String, kind: PreviewKind, onClose: () -> Unit,
    fullResolution: Boolean = false, onDisplayed: (() -> Unit)? = null, onFailure: (() -> Unit)? = null,
) {
    val cache = LocalContext.current.cacheDir
    if (kind != PreviewKind.Pdf && kind != PreviewKind.Image) {
        key(session.route.owner, LocalGrantRevision.current, path, kind) {
            DocumentTextPreview(session, name, path, cache, kind, onClose, onDisplayed, onFailure)
        }
        return
    }
    val copy = session.copy
    val displayed by rememberUpdatedState(onDisplayed)
    val failed by rememberUpdatedState(onFailure)
    key(session.route.owner, LocalGrantRevision.current, path, kind) {
        var retry by remember { mutableIntStateOf(0) }
        var page by remember { mutableIntStateOf(1) }
        var count by remember(retry) { mutableIntStateOf(1) }
        var pdf by remember(retry) { mutableStateOf<File?>(null) }
        var failure by remember(retry, page) { mutableStateOf(false) }
        var rendered by remember(retry, page) { mutableStateOf<RenderedAttachment?>(null) }
        LaunchedEffect(retry) {
            try {
                val result = session.previewAttachment(path, cache, previewByteLimit) { file ->
                    if (kind == PreviewKind.Pdf) {
                        pdf = file
                        awaitCancellation()
                    }
                    previewDecoding.withLock {
                        withContext(Dispatchers.IO) { RenderedAttachment(decodeAttachment(file, fullResolution)) }
                    }
                }
                rendered = result
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                failure = true
                failed?.invoke()
            }
        }
        val source = pdf
        LaunchedEffect(source, page) {
            if (source == null) return@LaunchedEffect
            try {
                val result = previewDecoding.withLock {
                    withContext(Dispatchers.IO) { renderPdfPage(source, page) }
                }
                if (!session.active()) throw CancellationException()
                rendered = result
                count = result.pages
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                failure = true
                failed?.invoke()
            }
        }
        NessieSheet(name, true, onClose, size = NessieSheetSize.Large, scrolls = false) {
            val current = rendered
            if (current != null && displayed != null) {
                LaunchedEffect(current) {
                    withFrameNanos { }
                    if (session.active()) displayed?.invoke()
                }
            }
            NessieAttachmentPreview(
                name, current?.image, copy("Loading…"),
                Modifier.weight(1f),
                error = copy("Could not read the selected file.").takeIf { failure },
                onRetry = { page = 1; retry++ },
                page = page, pageCount = count, onPageChange = { page = it },
            )
        }
    }
}

@Composable
internal fun PageAttachment(
    session: PageSession, actions: PageActions, name: String, path: String, mime: String,
    save: (String, String) -> Unit, fullResolution: Boolean = false,
    onDisplayed: (() -> Unit)? = null, onFailure: (() -> Unit)? = null,
    sizeBytes: Long = -1,
) {
    val context = LocalContext.current
    val kind = attachmentPreviewKind(mime, name)
    val copy = session.copy
    var open by remember(session.route.owner, LocalGrantRevision.current, name, path, kind) { mutableStateOf(false) }
    val ready = actions.busy == null
    val size = remember(context, copy.locale, sizeBytes) {
        if (sizeBytes < 0) null else {
            attachmentSize(context, copy, sizeBytes)
        }
    }
    fun openFile(share: Boolean) {
        actions.submit("open-file", copy("Could not read the selected file.")) {
            val file = pageCacheFile(session.download(path, name), context.cacheDir)
            val uri = FileProvider.getUriForFile(context, "${context.packageName}.FileSystemFileProvider", file)
            val contentType = mime.substringBefore(';').trim().ifEmpty { "application/octet-stream" }
            val intent = if (share) Intent(Intent.ACTION_SEND).apply {
                type = contentType
                putExtra(Intent.EXTRA_STREAM, uri)
            } else Intent(Intent.ACTION_VIEW).setDataAndType(uri, contentType)
            intent.clipData = ClipData.newRawUri(name, uri)
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            if (session.active()) context.openSystemChooser(intent, name)
        }
    }
    val preview: () -> Unit = { if (kind != null) open = true else openFile(false) }
    NessieAttachmentPill(name, detail = size, onClick = if (ready) preview else null)
    NessieButtonRow {
        NessieButton(copy("Save"), { save(path, name) }, enabled = ready, size = NessieButtonSize.Compact)
        NessieButton(copy("Share"), { openFile(true) }, enabled = ready, size = NessieButtonSize.Compact)
    }
    if (open && kind != null) {
        ScopedAttachmentPreview(session, name, path, kind, { open = false }, fullResolution, onDisplayed, onFailure)
    }
}
