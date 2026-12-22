package works.nessie.chat

import android.graphics.BitmapFactory
import android.util.Base64
import androidx.compose.runtime.*
import androidx.compose.ui.unit.dp
import java.io.File
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import works.nessie.ui.*

@Composable
internal fun DocumentTextPreview(
    session: PageSession, name: String, path: String, cache: File, kind: PreviewKind, close: () -> Unit,
    onDisplayed: (() -> Unit)? = null, onFailure: (() -> Unit)? = null,
) {
    val copy = session.copy
    var retry by remember { mutableIntStateOf(0) }
    var text by remember(retry) { mutableStateOf<String?>(null) }
    var office by remember(retry) { mutableStateOf<OfficePreview?>(null) }
    var failed by remember(retry) { mutableStateOf(false) }
    LaunchedEffect(retry) {
        try {
            if (kind == PreviewKind.Text) {
                text = session.previewAttachment(path, cache, 200_000L) {
                    withContext(Dispatchers.IO) { it.readBytes().decodeToString(throwOnInvalidSequence = true) }
                }
            } else {
                office = session.previewAttachment(path, cache, 16_000_000L) { file ->
                    withContext(Dispatchers.IO) {
                        val pictures = OfficePictures()
                        officePreview(file, kind, pictures::decode)
                    }
                }
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            failed = true
        }
    }
    val document = office
    val displayed by rememberUpdatedState(onDisplayed)
    val reportFailure by rememberUpdatedState(onFailure)
    LaunchedEffect(document, text, failed) {
        if (failed) reportFailure?.invoke()
        else if (text != null || document != null) {
            withFrameNanos { }
            if (session.active()) displayed?.invoke()
        }
    }
    NessieSheet(name, true, close, subtitle = copy("Text preview").takeIf { kind == PreviewKind.Text },
        size = NessieSheetSize.Large) {
        when {
            failed -> NessieErrorState(copy("Could not read the selected file."), onRetry = { retry++ })
            document != null -> {
                NessieHTMLPreview(document.html, height = 420.dp,
                    viewportWidth = if (kind == PreviewKind.Slides) 832 else 620)
                val tones = listOf(NessieTone.Info, NessieTone.Success, NessieTone.Warning, NessieTone.Accent)
                for (chart in document.charts) {
                    val title = chart.title.ifBlank { name }
                    NessieText(title, role = NessieTextRole.Label)
                    NessieTrendChart(title, chart.series.mapIndexed { i, label ->
                        NessieTrendSeries(label, tones[i % tones.size])
                    }, chart.points)
                }
            }
            text == null -> NessieSpinner(label = copy("Loading…"))
            else -> NessieText(text.orEmpty(), selectable = true)
        }
    }
}

/** Restrict decoded size across the entire document, independently of ZIP size. */
private class OfficePictures {
    private var remaining = 8_000_000L

    fun decode(bytes: ByteArray): String? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        val pixels = bounds.outWidth.toLong() * bounds.outHeight
        if (pixels > remaining || bounds.outMimeType !in setOf("image/png", "image/jpeg")) return null
        remaining -= pixels
        return "data:" + bounds.outMimeType + ";base64," + Base64.encodeToString(bytes, Base64.NO_WRAP)
    }
}
