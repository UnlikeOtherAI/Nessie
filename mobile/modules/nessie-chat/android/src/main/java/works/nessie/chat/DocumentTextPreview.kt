package works.nessie.chat

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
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
    var text by remember(retry) { mutableStateOf<TextStart?>(null) }
    var office by remember(retry) { mutableStateOf<OfficePreview?>(null) }
    var failed by remember(retry) { mutableStateOf(false) }
    LaunchedEffect(retry) {
        try {
            if (kind == PreviewKind.Text) {
                text = session.previewAttachment(path, cache, previewByteLimit) {
                    withContext(Dispatchers.IO) { textStart(it) }
                }
            } else {
                office = session.previewAttachment(path, cache, 16_000_000L) { file ->
                    withContext(Dispatchers.IO) {
                        val pictures = OfficePictures()
                        officePreview(file, kind, pictures::admit)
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
    val read = text
    val displayed by rememberUpdatedState(onDisplayed)
    val reportFailure by rememberUpdatedState(onFailure)
    LaunchedEffect(document, text, failed) {
        if (failed) reportFailure?.invoke()
        else if (text != null || document != null) {
            withFrameNanos { }
            if (session.active()) displayed?.invoke()
        }
    }
    // A document lists its blocks itself, row by row as they are scrolled to, so its sheet does not scroll.
    val isText = kind == PreviewKind.Text
    NessieSheet(
        name, true, close, subtitle = copy("Text preview").takeIf { isText },
        size = NessieSheetSize.Large, scrolls = isText,
    ) {
        when {
            failed -> NessieErrorState(copy("Could not read the selected file."), onRetry = { retry++ })
            document != null -> OfficePreviewView(document, session, name, Modifier.weight(1f).fillMaxWidth())
            read == null -> NessieSpinner(label = copy("Loading…"))
            else -> {
                NessieText(read.text, selectable = true)
                if (read.cut) {
                    NessieText(copy("Preview shortened. Download the file to read it in full."),
                        role = NessieTextRole.Footnote)
                }
            }
        }
    }
}

private const val TEXT_START = 512 * 1024

/** As much of a file as a preview shows, and whether there is more of it. */
internal class TextStart(val text: String, val cut: Boolean)

/** Reads the start of a text file. A character that the limit would divide is left out. */
internal fun textStart(file: File, limit: Int = TEXT_START): TextStart {
    if (file.length() <= limit) return TextStart(file.readBytes().decodeToString(), false)
    val bytes = ByteArray(limit + 1)
    var filled = 0
    file.inputStream().use { source ->
        while (filled < bytes.size) {
            val count = source.read(bytes, filled, bytes.size - filled)
            if (count < 0) break
            filled += count
        }
    }
    var end = minOf(limit, filled)
    // UTF-8 marks every byte after a character's first with the bits 10.
    while (end > 0 && end < filled && bytes[end].toInt() and 0xC0 == 0x80) end--
    return TextStart(bytes.decodeToString(0, end), true)
}
