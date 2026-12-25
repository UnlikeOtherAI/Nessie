package works.nessie.chat

import android.text.Html
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import works.nessie.ui.*

private val entity = Regex("&(?:#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z]+);")

internal fun parseEmail(document: String, links: Boolean, canCompose: Boolean): List<EmailBlock> {
    val decoded = mutableMapOf<String, String>()
    return emailBlocks(mailBodyMarkup(document), links, canCompose) { value ->
        if ('&' !in value) value else entity.replace(value) { match ->
            decoded.getOrPut(match.value) { Html.fromHtml(match.value, Html.FROM_HTML_MODE_COMPACT).toString() }
        }
    }
}

/** Keep mail and campaign text in the enclosing Compose scroll and accessibility tree.
 * Campaign previews use only the artwork already supplied with the snapshot. */
@Composable
internal fun NativeEmailBody(
    session: PageSession, html: String, modifier: Modifier = Modifier, reveal: Boolean = false,
    canCompose: Boolean = false, onLink: ((String) -> Unit)? = null, onRendered: (() -> Unit)? = null,
) {
    val links = onLink != null
    val document = readPage(Triple(html, links, canCompose), 0) {
        withContext(Dispatchers.Default) { parseEmail(html, links, canCompose) }
    }
    if (document.failed) {
        NessieErrorState(session.copy("Could not read the selected file."), layout = NessieStateLayout.Inline)
    }
    if (document.loading) NessieSpinner(label = session.copy("Loading…"))
    val blocks = document.value ?: return
    // Approval cards gate their Send button on the body having drawn; the parse landing is
    // the native equivalent of the old preview's onRendered.
    val renderedCallback by rememberUpdatedState(onRendered)
    LaunchedEffect(document.value) { renderedCallback?.invoke() }
    val images = remember(blocks, reveal) {
        blocks.mapNotNull { it.image }.filter { reveal || it.startsWith("data:image/") }.distinct().take(20).toSet()
    }
    val decoded = remember(images, reveal) { mutableStateMapOf<String, ImageBitmap>() }
    LaunchedEffect(decoded) {
        for (url in images) readingImage(url, reveal, 1024)?.let { decoded[url] = it }
    }
    Column(
        modifier.fillMaxWidth().background(NessieTheme.palette.surface),
        verticalArrangement = Arrangement.spacedBy(NessieSpace.s2),
    ) {
        for (block in blocks) {
            val image = block.image?.let { decoded[it] }
            val label = block.runs.firstOrNull()?.text.orEmpty()
            if (image != null) {
                val align = when (block.alignment) {
                    TextAlign.Center -> Alignment.Center
                    TextAlign.Right -> Alignment.CenterEnd
                    else -> Alignment.CenterStart
                }
                BoxWithConstraints(Modifier.fillMaxWidth(), contentAlignment = align) {
                    val width = minOf(maxWidth, image.width.dp, block.imageWidth?.dp ?: maxWidth)
                    NessieAttachmentPreview(label, image, session.copy("Loading…"),
                        Modifier.width(width).aspectRatio(image.width.toFloat() / image.height))
                }
            }
            if (image == null || block.runs.any { it.target != null }) {
                val runs = if (block.image != null && label.isBlank()) {
                    block.runs.map { it.copy(text = it.target.orEmpty()) }
                } else block.runs
                if (runs.any { it.text.isNotEmpty() }) {
                    NessieRichText(runs, role = if (block.heading) NessieTextRole.Heading else NessieTextRole.Body,
                        isHeading = block.heading, selectable = true, alignment = block.alignment,
                        onLink = onLink ?: {})
                }
            }
        }
    }
}
