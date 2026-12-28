package works.nessie.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.Measurable
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import works.nessie.ui.NessieBrandMark
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieMarkName
import java.net.URI

/** An agent's words as T3 sets them: 16-point text, code without a tile, files with their own icon. */
@Composable
internal fun T3Markdown(
    session: PageSession, text: String, modifier: Modifier = Modifier.fillMaxWidth(), ink: T3Ink = T3Ink.Foreground,
) {
    val handler = LocalUriHandler.current
    val follow = remember(session, handler) {
        { url: String ->
            if (session.active()) {
                if (t3Link(url) == T3Link.App) session.open(url)
                else if (!session.follow(url)) runCatching { handler.openUri(url) }
            }
        }
    }
    val parts = remember(text) { transcriptParts(text) }
    SelectionContainer(modifier) { T3Blocks(parts, ink, follow) }
}

/** What a link in a session leads to. A path on the computer is a file; the phone shows its name. */
internal enum class T3Link { Web, GitHub, File, App }

private val computerFolders = listOf(
    "/Users/", "/home/", "/private/", "/tmp/", "/var/", "/Volumes/", "/opt/", "/etc/")

internal fun t3Link(target: String): T3Link {
    val external = cardExternalUrl(target)
    if (external != null) {
        val host = runCatching { URI(external).host }.getOrNull().orEmpty().lowercase()
        return if (host == "github.com" || host.endsWith(".github.com")) T3Link.GitHub else T3Link.Web
    }
    val file = cardAppPath(target) == null || computerFolders.any(target::startsWith) ||
        '.' in target.substringBefore('?').substringBefore('#').substringAfterLast('/')
    return if (file) T3Link.File else T3Link.App
}

internal fun t3FileIcon(name: String): NessieIconName =
    when (name.substringAfterLast('.', "").lowercase().takeWhile(Char::isLetterOrDigit)) {
        "png", "jpg", "jpeg", "gif", "webp", "svg", "heic", "ico" -> NessieIconName.FileImage
        "mp4", "mov", "webm" -> NessieIconName.FileVideo
        "mp3", "wav", "m4a" -> NessieIconName.FileAudio
        "md", "txt", "pdf", "doc", "docx", "rtf" -> NessieIconName.FileText
        "zip", "gz", "tar", "ipa", "apk" -> NessieIconName.FileArchive
        "" -> NessieIconName.Folder
        else -> NessieIconName.FileCode
    }

@Composable
private fun T3Blocks(parts: List<TranscriptPart>, ink: T3Ink, follow: (String) -> Unit) {
    Column {
        parts.forEachIndexed { index, part ->
            val previous = parts.getOrNull(index - 1)
            // List items stand closer together than paragraphs.
            val gap = if (previous == null) 0.dp else if (part.marker != null && previous.marker != null) 4.dp else 8.dp
            Box(Modifier.padding(top = gap)) { T3Block(part, index == 0, ink, follow) }
        }
    }
}

@Composable
private fun T3Block(part: TranscriptPart, first: Boolean, ink: T3Ink, follow: (String) -> Unit) {
    val marker = part.marker
    when {
        part.code -> T3Code(part.language, part.text)
        part.rule -> Box(Modifier.padding(vertical = 8.dp).fillMaxWidth().height(1.dp).t3Fill(T3Ink.Border))
        part.quote -> Row(Modifier.height(IntrinsicSize.Min)) {
            Box(Modifier.width(2.dp).fillMaxHeight().t3Fill(T3Ink.Border))
            Box(Modifier.padding(start = 12.dp)) { T3Blocks(part.children, T3Ink.Muted, follow) }
        }
        marker != null -> Row(Modifier.padding(start = 12.dp * part.indent)) {
            val checked = part.checked
            if (checked != null) {
                Box(Modifier.padding(top = 3.dp, end = 10.dp)) {
                    T3Icon(if (checked) NessieIconName.CheckboxOn else NessieIconName.CheckboxOff, 16.dp,
                        if (checked) T3Ink.Link else T3Ink.Muted)
                }
            } else {
                T3Text(marker, Modifier.widthIn(min = t3Scaled(if (marker == "•") 8.dp else 18.dp)), T3Size.Body,
                    ink = T3Ink.Muted, align = TextAlign.End, digits = true)
                Box(Modifier.width(t3Scaled(12.dp)))
            }
            T3Words(part.source, Modifier.weight(1f), ink = ink, follow = follow)
        }
        part.table.isNotEmpty() -> T3Table(part, ink, follow)
        part.heading -> T3Words(
            part.source, Modifier.padding(top = if (first) 0.dp else 8.dp).semantics { heading() },
            16f * (1.6f - part.level.coerceIn(1, 6) * 0.1f), FontWeight.Bold, ink, follow = follow)
        else -> T3Words(part.source, ink = ink, follow = follow)
    }
}

/** One paragraph's words, with the icons T3 sets before a file and before a site it knows. */
@Composable
private fun T3Words(
    source: String, modifier: Modifier = Modifier, size: Float = 16f, weight: FontWeight = FontWeight.Normal,
    ink: T3Ink = T3Ink.Foreground, align: TextAlign = TextAlign.Unspecified, follow: (String) -> Unit,
) {
    val dark = LocalT3Dark.current
    val (words, icons) = remember(source, dark, size, follow) { t3Inline(source, dark, size, follow) }
    val inline = icons.mapValues { (_, icon) ->
        InlineTextContent(Placeholder(1.15.em, 1.em, PlaceholderVerticalAlign.TextCenter)) {
            Box(Modifier.fillMaxHeight(), contentAlignment = Alignment.CenterStart) {
                if (icon == null) NessieBrandMark(NessieMarkName.Github, t3Scaled((size * 0.95f).dp),
                    tint = T3Ink.Link.color)
                else T3Icon(icon, (size * 0.95f).dp, T3Ink.File)
            }
        }
    }
    val line = if (size == 16f) 23f else size * 1.35f
    BasicText(words, modifier, inlineContent = inline,
        style = t3Style(size.sp, line.sp, weight).copy(color = ink.color, textAlign = align))
}

private val marked = Regex("""[`*_~\[\\]|https?://""")

/** The words and the icons among them, by the place each has. A null icon is GitHub's mark. */
private fun t3Inline(
    source: String, dark: Boolean, size: Float, follow: (String) -> Unit,
): Pair<AnnotatedString, Map<String, NessieIconName?>> {
    val icons = LinkedHashMap<String, NessieIconName?>()
    val builder = AnnotatedString.Builder()
    fun icon(name: NessieIconName?) {
        val id = "icon-${icons.size}"
        icons[id] = name
        builder.appendInlineContent(id, "\u200b")
    }
    fun write(words: String) {
        for (run in transcriptRuns(words, anyTarget = true)) {
            val style = SpanStyle(
                fontWeight = if (run.bold) FontWeight.Bold else null,
                fontStyle = if (run.italic) FontStyle.Italic else null,
                fontFamily = if (run.code) FontFamily.Monospace else null,
                fontSize = if (run.code) (size * 0.9f).sp else TextUnit.Unspecified,
                textDecoration = if (run.strike) TextDecoration.LineThrough else null,
            )
            val target = run.target
            if (target == null) builder.withStyle(style) {
                // Bold words can hold a link or code of their own.
                if ((run.bold || run.italic || run.strike) && marked.containsMatchIn(run.text)) write(run.text)
                else append(run.text)
            } else when (val link = t3Link(target)) {
                T3Link.File -> {
                    // A path says little on a phone; its last part is the file.
                    val name = run.text.trim('`').let { it.substringAfterLast('/').ifEmpty { it } }
                    icon(t3FileIcon(target.substringBefore('#').substringAfterLast('/').substringBefore(':')))
                    builder.withStyle(SpanStyle(T3Ink.File.of(dark), fontWeight = FontWeight.Medium)) { append(name) }
                }
                else -> {
                    if (link == T3Link.GitHub) icon(null)
                    val look = SpanStyle(T3Ink.Link.of(dark),
                        textDecoration = if (link == T3Link.Web) TextDecoration.Underline else null)
                    builder.withLink(LinkAnnotation.Clickable(target, TextLinkStyles(look)) { follow(target) }) {
                        append(run.text.trim('`'))
                    }
                }
            }
        }
    }
    write(source)
    return builder.toAnnotatedString() to icons
}

/** Columns as wide as their longest cell, up to 260 points, in a frame that scrolls sideways. */
@Composable
private fun T3Table(part: TranscriptPart, ink: T3Ink, follow: (String) -> Unit) {
    val shape = RoundedCornerShape(8.dp)
    val edge = T3Ink.Border.color
    val columns = part.columns.size
    Box(Modifier.padding(vertical = 4.dp).horizontalScroll(rememberScrollState())) {
        Layout(modifier = Modifier.clip(shape).border(0.5.dp, edge, shape), content = {
            part.table.forEachIndexed { row, cells ->
                cells.forEachIndexed { column, cell ->
                    val align = when (part.columns[column]) {
                        TranscriptColumn.Start -> TextAlign.Start
                        TranscriptColumn.Center -> TextAlign.Center
                        TranscriptColumn.End -> TextAlign.End
                    }
                    val header = row == 0
                    val ground = if (header) T3Ink.Code.color else Color.Transparent
                    Box(Modifier.background(ground).drawBehind {
                        val line = 0.5.dp.toPx()
                        if (!header) drawLine(edge, Offset.Zero, Offset(this.size.width, 0f), line)
                        if (column > 0) drawLine(edge, Offset.Zero, Offset(0f, this.size.height), line)
                    }.padding(horizontal = 10.dp, vertical = 7.dp)) {
                        T3Words(cell, Modifier.fillMaxWidth(), align = align, ink = ink, follow = follow,
                            weight = if (header) FontWeight.Bold else FontWeight.Normal)
                    }
                }
            }
        }) { cells, _ ->
            val limit = 280.dp.roundToPx()
            fun column(index: Int): List<Measurable> = cells.filterIndexed { at, _ -> at % columns == index }
            val widths = List(columns) { index ->
                column(index).maxOf { it.maxIntrinsicWidth(Constraints.Infinity) }.coerceAtMost(limit)
            }
            val heights = cells.chunked(columns).map { row ->
                row.mapIndexed { index, cell -> cell.minIntrinsicHeight(widths[index]) }.max()
            }
            val placed = cells.mapIndexed { at, cell ->
                cell.measure(Constraints.fixed(widths[at % columns], heights[at / columns]))
            }
            layout(widths.sum(), heights.sum()) {
                placed.forEachIndexed { at, cell ->
                    cell.placeRelative(widths.take(at % columns).sum(), heights.take(at / columns).sum())
                }
            }
        }
    }
}
