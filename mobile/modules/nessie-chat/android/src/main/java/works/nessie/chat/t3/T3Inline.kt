package works.nessie.chat

import android.content.Context
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.painter.BitmapPainter
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.platform.LocalContext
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
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import org.json.JSONObject
import works.nessie.ui.NessieBrandMark
import works.nessie.ui.NessieMarkName
import java.net.URI
import java.util.concurrent.ConcurrentHashMap

/**
 * A file a message names, by T3's rules (`packages/t3-feed/src/paths.ts`): its icon and its short name. A [bare] one
 * stands in the text without a link or code around it.
 */
@Immutable
internal data class T3FileChip(val label: String, val icon: String, val bare: Boolean, val thread: Boolean = false)

/** The files of a text, by the link's address without its escapes or by the words that name the file. */
internal fun JSONObject.t3Files(): Map<String, T3FileChip> {
    val paths = optJSONObject("paths") ?: return emptyMap()
    return paths.keys().asSequence().associateWith { key ->
        val file = paths.obj(key)
        T3FileChip(file.text("label"), file.text("icon"), file.optBoolean("bare"), file.optBoolean("thread"))
    }
}

/** What a link in a session leads to, unless it is a file. */
internal enum class T3Link { Web, GitHub, Thread, App, None }

private val computerFolders = listOf(
    "/Users/", "/home/", "/private/", "/tmp/", "/var/", "/Volumes/", "/opt/", "/etc/")

internal fun t3Link(target: String): T3Link {
    if (target.startsWith("t3-thread://") || target.startsWith("https://app.t3.codes/threads/")) return T3Link.Thread
    val external = cardExternalUrl(target)
    if (external != null) {
        val host = runCatching { URI(external).host }.getOrNull().orEmpty().lowercase()
        return if (host == "github.com" || host.endsWith(".github.com")) T3Link.GitHub else T3Link.Web
    }
    val onDisk = cardAppPath(target) == null || computerFolders.any(target::startsWith) ||
        '.' in target.substringBefore('?').substringBefore('#').substringAfterLast('/')
    return if (onDisk) T3Link.None else T3Link.App
}

/** The Pierre file icons T3's app ships, and its pictures of two providers (`file-icons.gradle`). */
internal object T3FileIcons {
    private val cache = ConcurrentHashMap<String, Painter>()

    fun painter(context: Context, name: String): Painter? = cache[name]
        ?: (read(context, "pierre_$name") ?: read(context, "pierre_default"))?.also { cache[name] = it }

    /** The makers whose colours run into each other: pictures, not marks in one ink. */
    fun provider(context: Context, driver: String): Painter? {
        if (driver != "antigravity" && driver != "muse") return null
        return cache["provider $driver"] ?: read(context, "provider_$driver")?.also { cache["provider $driver"] = it }
    }

    private fun read(context: Context, file: String): Painter? = runCatching {
        context.assets.open("file-icons/$file.png").use(BitmapFactory::decodeStream)
    }.getOrNull()?.let { BitmapPainter(it.asImageBitmap()) }
}

/** One paragraph's words, with files as chips and GitHub's mark before its links. */
@Composable
internal fun T3Words(
    source: String, modifier: Modifier = Modifier, size: Float = 16f, weight: FontWeight = FontWeight.Normal,
    ink: T3Ink = T3Ink.Foreground, align: TextAlign = TextAlign.Unspecified, files: Map<String, T3FileChip>,
    follow: (String) -> Unit,
) {
    val dark = LocalT3Dark.current
    val links = LocalT3ThreadLinks.current
    val (words, icons) = remember(source, dark, size, ink, files, links, follow) {
        T3Line(dark, size, ink, files, links, follow).read(source)
    }
    val context = LocalContext.current.applicationContext
    val inline = icons.mapValues { (_, item) ->
        val icon = item.name
        val thread = item.thread
        // A chip's icon is as large as its letters, five points in and a quarter of itself before the name.
        val width: TextUnit = if (icon == null || icon == THREAD_ICON) 1.25.em else (1.25f + 5 / size).em
        InlineTextContent(Placeholder(width, 1.em, PlaceholderVerticalAlign.TextCenter)) {
            Box(Modifier.fillMaxHeight(), contentAlignment = Alignment.CenterStart) {
                if (icon == null) NessieBrandMark(NessieMarkName.Github, t3Scaled(size.dp), tint = T3Ink.Link.color)
                else if (thread != null && thread.glyph.isNotEmpty()) {
                    T3ProjectIcon(thread.glyph, thread.color, thread.project, size.dp)
                } else if (icon == THREAD_ICON) T3Symbol(T3Glyph.BubbleLeft, t3Scaled((size * 0.85).dp), T3Ink.ThreadLink)
                else T3FileIcons.painter(context, icon)?.let {
                    Image(it, null, Modifier.offset(x = t3Scaled(5.dp)).size(t3Scaled(size.dp)))
                }
            }
        }
    }
    val line = if (size == 16f) 23f else size * 1.35f
    BasicText(words, modifier, inlineContent = inline,
        style = t3Style(size.sp, line.sp, weight).copy(color = ink.color, textAlign = align))
}

private data class InlineMark(val name: String?, val thread: T3LinkedThread?)
private const val THREAD_ICON = "t3-thread"
private val marked = Regex("""[`*_~\[\\]|https?://""")

/** Turns one paragraph's Markdown into words and the icons among them, by the place each has. */
private class T3Line(
    private val dark: Boolean, private val size: Float, private val ink: T3Ink,
    private val files: Map<String, T3FileChip>, private val threads: Map<String, T3LinkedThread>,
    private val follow: (String) -> Unit,
) {
    private val icons = LinkedHashMap<String, InlineMark>()
    private val builder = AnnotatedString.Builder()
    private val bare = files.filterValues(T3FileChip::bare).keys.sortedByDescending(String::length)

    /** A null icon is GitHub's mark. */
    fun read(source: String): Pair<AnnotatedString, Map<String, InlineMark>> {
        write(source)
        return builder.toAnnotatedString() to icons
    }

    private fun icon(name: String?, thread: T3LinkedThread? = null) {
        val id = "icon-${icons.size}"
        icons[id] = InlineMark(name, thread)
        // Do not leave the icon behind at the end of the preceding line.
        if (name == THREAD_ICON) {
            builder.appendInlineContent(id)
            builder.append('\u2060')
        } else builder.appendInlineContent(id, "\u200b")
    }

    private fun chip(file: T3FileChip) {
        icon(file.icon)
        // The name stays on one line, and what follows stands about five points off. Spacing the last letter instead
        // would open a gap before it as well: Android 15 puts half of a letter's spacing on each side.
        val name = file.label.replace(' ', '\u00a0') + '\u00a0'
        builder.withStyle(SpanStyle(T3Ink.File.of(dark), fontWeight = FontWeight.Medium)) { append(name) }
    }

    private fun write(words: String) {
        for (run in transcriptRuns(words, anyTarget = true)) {
            val target = run.target
            val style = SpanStyle(
                color = if (run.code) codeInk().of(dark) else ink.of(dark),
                fontWeight = if (run.bold) FontWeight.Bold else null,
                fontStyle = if (run.italic) FontStyle.Italic else null,
                fontFamily = if (run.code) FontFamily.Monospace else null,
                fontSize = if (run.code) (size * 0.9f).sp else TextUnit.Unspecified,
                textDecoration = if (run.strike) TextDecoration.LineThrough else null,
            )
            if (target != null) link(run.text.trim('`'), target) else builder.withStyle(style) {
                val file = files[run.text]?.takeIf { run.code && !it.thread }
                // Bold words can hold a link or code of their own.
                if (file != null) chip(file)
                else if ((run.bold || run.italic || run.strike) && marked.containsMatchIn(run.text)) write(run.text)
                else if (run.code) append(run.text)
                else plain(run.text)
            }
        }
    }

    private fun codeInk() = if (ink == T3Ink.BubbleInk) T3Ink.BubbleMuted else T3Ink.Muted

    /** Words that may name files by their whole path. */
    private fun plain(words: String) {
        var at = 0
        while (bare.isNotEmpty()) {
            val next = words.findAnyOf(bare, at) ?: break
            val file = files[next.second] ?: break
            builder.append(words.substring(at, next.first))
            if (file.thread) link(file.label, next.second) else chip(file)
            at = next.first + next.second.length
        }
        builder.append(words.substring(at))
    }

    private fun link(label: String, target: String) {
        val link = t3Link(target)
        val file = files[Uri.decode(target)]
        if (file != null && !file.thread && link != T3Link.App) return chip(file)
        if (link == T3Link.None) return plain(label)
        if (link == T3Link.GitHub) icon(null)
        val isThread = link == T3Link.Thread
        val look = if (isThread) SpanStyle(T3Ink.ThreadLink.of(dark), fontWeight = FontWeight.Medium)
            else SpanStyle(T3Ink.Link.of(dark), textDecoration = if (link == T3Link.Web) TextDecoration.Underline else null)
        builder.withLink(LinkAnnotation.Clickable(target, TextLinkStyles(look)) { follow(target) }) {
            val thread = if (isThread) threads[target] else null
            if (isThread) icon(THREAD_ICON, thread)
            append(thread?.title ?: label)
        }
    }
}
