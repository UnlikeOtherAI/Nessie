package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import works.nessie.ui.*

/** Markdown cut at the pictures that are attachments of this team. The words between keep their own reader. */
internal sealed interface InlinePart {
    data class Words(val text: String) : InlinePart
    data class Picture(val attachment: String, val alt: String) : InlinePart
}

private val tallestPicture = 480.dp
private val inlineEscape = Regex("""\\([^\w\s])""")

/** Code comes first, so a picture's source inside a code block or a snippet stays what it is: code. */
private val inlinePicture = Regex(
    """^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[^\n]*$|\z)""" +
        """|(?<![\\`])(`+)(?!`)[^\n]+?(?<!`)\2(?!`)""" +
        """|(?<!\\)!\[((?:\\.|[^\]\\\n])*)]\(/api/attachments/([0-9a-f-]{36})\)""",
    RegexOption.MULTILINE,
)

internal fun inlineParts(markdown: String): List<InlinePart> {
    if ("](/api/attachments/" !in markdown) return listOf(InlinePart.Words(markdown))
    return buildList {
        var cursor = 0
        fun words(end: Int) {
            val text = markdown.substring(cursor, end)
            if (text.isNotBlank()) add(InlinePart.Words(text))
        }
        for (match in inlinePicture.findAll(markdown)) {
            val attachment = match.groupValues[4].ifEmpty { null } ?: continue
            words(match.range.first)
            add(InlinePart.Picture(attachment, match.groupValues[3].replace(inlineEscape, "$1")))
            cursor = match.range.last + 1
        }
        words(markdown.length)
    }
}

/** Markdown with its attached pictures in their places. [words] draws the text around them. */
@Composable
internal fun InlinePictures(session: PageSession, markdown: String, words: @Composable (String) -> Unit) {
    val parts = remember(markdown) { inlineParts(markdown) }
    val only = parts.singleOrNull()
    if (only is InlinePart.Words) return words(only.text)
    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
        for ((index, part) in parts.withIndex()) key(index) {
            when (part) {
                is InlinePart.Words -> words(part.text)
                is InlinePart.Picture -> InlinePicture(session, part)
            }
        }
    }
}

/** One attached picture: at its own size up to the width of the text, and whole on a tap. */
@Composable
private fun InlinePicture(session: PageSession, picture: InlinePart.Picture) {
    val copy = session.copy
    val cache = LocalContext.current.cacheDir
    val path = "/api/attachments/${picture.attachment}"
    val name = picture.alt.ifBlank { copy("Image") }
    key(session.route.owner, LocalGrantRevision.current, path) {
        var attempt by remember { mutableIntStateOf(0) }
        var open by remember { mutableStateOf(false) }
        var image by remember { mutableStateOf<ImageBitmap?>(null) }
        var gone by remember { mutableStateOf(false) }
        var failed by remember(attempt) { mutableStateOf(false) }
        LaunchedEffect(attempt) {
            try {
                image = session.attachmentImage(path, cache).asImageBitmap()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                gone = error is PageFailure && error.code in setOf("HTTP_404", "HTTP_410")
                failed = true
            }
        }
        val shown = image
        if (shown != null) {
            NessiePressable({ open = true }, feedback = NessieFeedback.Fade, label = name) {
                OutreachImage(shown, name, tallestPicture, Modifier.widthIn(max = shown.width.dp))
            }
        } else {
            val detail = when {
                gone -> copy("Image removed")
                failed -> copy("Could not load the picture. Tap to try again.")
                else -> copy("Image loading")
            }
            NessieAttachmentPill(name, detail = detail, icon = NessieIconName.Image,
                onClick = if (failed && !gone) ({ attempt++ }) else null)
        }
        if (open) ScopedAttachmentPreview(session, name, path, PreviewKind.Image, { open = false })
    }
}
