package works.nessie.chat

import androidx.compose.ui.text.style.TextAlign
import works.nessie.ui.NessieRichRun

internal data class EmailBlock(
    val runs: List<NessieRichRun>, val heading: Boolean = false, val image: String? = null,
    val alignment: TextAlign? = null, val imageWidth: Float? = null,
)

private data class EmailFrame(
    val tag: String = "", val hidden: Boolean = false, val pre: Boolean = false,
    val heading: Boolean = false, val run: NessieRichRun = NessieRichRun(""), var count: Int = 0,
    val alignment: TextAlign? = null,
)

private val hiddenTags = setOf("head", "title", "style", "script", "iframe", "object", "svg", "template",
    "noscript", "video", "audio")
private val emptyTags = setOf("br", "hr", "img", "input", "meta", "link", "source", "area", "wbr", "base", "col")
private val headings = setOf("h1", "h2", "h3", "h4", "h5", "h6")
private val blocks = headings + setOf("div", "p", "li", "pre", "blockquote", "article", "section", "header",
    "footer", "main", "tr", "table", "ul", "ol", "form", "fieldset", "legend", "option")
private val spaces = Regex("[ \\t\\n\\r]+")
private val attr = Regex("""([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?""")

/** Read text and inline formatting, never execute markup or resolve a relative URL.
 * A single pass over tags avoids a recursive document tree for deeply quoted mail. */
internal fun emailBlocks(
    html: String, links: Boolean, canCompose: Boolean, decode: (String) -> String,
): List<EmailBlock> {
    val result = mutableListOf<EmailBlock>()
    val stack = mutableListOf(EmailFrame())
    val runs = mutableListOf<NessieRichRun>()
    var heading = false
    var alignment: TextAlign? = null
    var length = 0
    var pendingSpace = false
    fun flush() {
        if (runs.isNotEmpty()) result.add(EmailBlock(runs.toList(), heading, alignment = alignment))
        runs.clear()
        length = 0
        pendingSpace = false
    }
    fun append(raw: String, frame: EmailFrame) {
        if (raw.isEmpty() || frame.hidden) return
        val value = if (frame.pre) raw else raw.replace(spaces, " ")
        val words = if (frame.pre) value else value.trim(' ')
        if (words.isNotEmpty()) {
            if (length > 12000 && !frame.pre && (pendingSpace || value.startsWith(' '))) flush()
            val gap = (pendingSpace || !frame.pre && value.startsWith(' ')) && length > 0 &&
                !runs.last().text.endsWith('\n') && !words.startsWith('\n')
            val text = if (gap) " $words" else words
            runs.add(frame.run.copy(text = text))
            heading = frame.heading
            alignment = frame.alignment
            length += text.length
        }
        pendingSpace = !frame.pre && value.endsWith(' ')
    }
    var at = 0
    while (at < html.length) {
        val parent = stack.last()
        if (html[at] != '<') {
            val end = html.indexOf('<', at).let { if (it < 0) html.length else it }
            if (!parent.hidden) append(decode(html.substring(at, end)), parent)
            at = end
            continue
        }
        if (html.startsWith("<!--", at)) {
            val end = html.indexOf("-->", at + 4)
            if (end < 0) break
            at = end + 3
            continue
        }
        val next = html.getOrNull(at + 1)
        if (next == null || !(next.isLetter() || next in "/!?")) {
            append("<", parent)
            at++
            continue
        }
        var end = at + 1
        var quoted: Char? = null
        while (end < html.length) {
            val char = html[end]
            if (quoted != null) {
                if (quoted == char) quoted = null
            } else if (char == '"' || char == '\'') quoted = char
            else if (char == '>') break
            end++
        }
        if (end == html.length) break
        val token = html.substring(at + 1, end)
        at = end + 1
        if (next == '!' || next == '?') continue
        val name = token.removePrefix("/").takeWhile { it.isLetterOrDigit() || it in "-:" }.lowercase()
        if (name.isEmpty()) continue
        if (next == '/') {
            val index = stack.indexOfLast { it.tag == name }
            if (index > 0) {
                if (!parent.hidden && name in blocks) flush()
                stack.subList(index, stack.size).clear()
            }
            continue
        }
        val attributes = if (parent.hidden) emptyMap() else attr.findAll(token, name.length).associate { match ->
            match.groupValues[1].lowercase() to (match.groups[2] ?: match.groups[3] ?: match.groups[4])?.value.orEmpty()
        }
        val style = attributes["style"].orEmpty().lowercase().filterNot(Char::isWhitespace)
        val hidden = parent.hidden || name in hiddenTags || "hidden" in attributes ||
            attributes["aria-hidden"] == "true" || "display:none" in style || "visibility:hidden" in style
        val target = if (links && name == "a") mailReadingTarget(decode(attributes["href"].orEmpty()), canCompose)
            else parent.run.target
        val run = parent.run.copy(
            bold = parent.run.bold || name == "b" || name == "strong" || name in headings || "font-weight:bold" in style,
            italic = parent.run.italic || name == "em" || name == "i" || "font-style:italic" in style,
            code = parent.run.code || name == "code" || name == "pre" || name == "tt",
            strike = parent.run.strike || name == "s" || name == "strike" || name == "del",
            underline = parent.run.underline || name == "u" || "text-decoration:underline" in style,
            target = target,
        )
        val align = when (style.substringAfter("text-align:", "").substringBefore(';').ifEmpty { attributes["align"] }) {
            "left" -> TextAlign.Left
            "center" -> TextAlign.Center
            "right" -> TextAlign.Right
            else -> parent.alignment
        }
        val frame = EmailFrame(name, hidden, parent.pre || name == "pre", parent.heading || name in headings, run,
            alignment = align)
        if (!hidden) {
            if (name in blocks) flush()
            when (name) {
                "blockquote" -> append("❯ ", frame)
                "li" -> {
                    val list = stack.lastOrNull { it.tag == "ul" || it.tag == "ol" }
                    append(if (list?.tag == "ol") (++list.count).toString() + ". " else "• ", frame)
                }
                "br", "hr" -> append("\n", frame.copy(pre = true))
                "td", "th" -> pendingSpace = true
                "img" -> {
                    val raw = attributes["data-blocked-src"] ?: attributes["src"].orEmpty()
                    val url = if (raw.startsWith("data:image/")) raw else decode(raw).let {
                        cardExternalUrl(if (it.startsWith("//")) "https:$it" else it)
                    }
                    val alt = decode(attributes["alt"].orEmpty())
                    if (url == null) append(alt, frame) else {
                        flush()
                        val width = attributes["width"]?.trim()?.toFloatOrNull()?.takeIf { it.isFinite() && it > 0 }
                        result.add(EmailBlock(listOf(run.copy(text = alt)), image = url, imageWidth = width, alignment = align))
                    }
                }
            }
        }
        if (name !in emptyTags && !token.endsWith('/')) {
            require(stack.size < 512)
            stack.add(frame)
        }
    }
    flush()
    return result
}
