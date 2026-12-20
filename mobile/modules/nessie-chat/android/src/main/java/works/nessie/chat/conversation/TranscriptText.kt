package works.nessie.chat

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import org.json.JSONObject
import works.nessie.ui.*

internal data class TranscriptPart(
    val text: String,
    val code: Boolean = false,
    val heading: Boolean = false,
    val strong: Boolean = false,
    val runs: List<NessieRichRun> = emptyList(),
    val marker: String? = null,
    val language: String = "",
    val checked: Boolean? = null,
    val quote: Boolean = false,
    val rule: Boolean = false,
    val table: List<List<String>> = emptyList(),
    val columns: List<TranscriptColumn> = emptyList(),
    val indent: Int = 0,
    val children: List<TranscriptPart> = emptyList(),
)

internal enum class TranscriptColumn { Start, Center, End }

private val checkItem = Regex("""^ {0,12}[-*+] +\[( |x|X)]\s+(.+)$""")
private val quoted = Regex("""^ {0,3}> ?(.*)$""")
private val ruleLine = Regex("""^ {0,3}(-{3,}|\*{3,}|_{3,})\s*$""")
private val alignment = Regex(""":?-{3,}:?""")
private val cellBoundary = Regex("""(?<!\\)\|""")
private fun cells(line: String): List<String> =
    line.trim().removePrefix("|").removeSuffix("|").split(cellBoundary).map { it.trim().replace("\\|", "|") }

private val fence = Regex("""^ {0,3}(`{3,}|~{3,})(.*)$""")
private val heading = Regex("""^ {0,3}#{1,6}[ \t]+(.+)$""")
private val listItem = Regex("""^ {0,12}([-+*]|[0-9]{1,9}[.)]) +(.+)$""")
private val inline = Regex(
    """\\[^\w\s]|(?<!`)(`+)([^\n]+?)\1(?!`)|\[([^\[\]\n]{1,500})\]\(([^()\s]{1,2048})\)""" +
        """|https?://[^\s<>`]+|\*\*\*[^\n]+?\*\*\*|___[^\n]+?___|\*\*[^\n]+?\*\*""" +
        """|__[^\n]+?__|(?<!\w)_[^\n]+?_(?!\w)|\*[^\n]+?\*|~~[^\n]+?~~""",
)

internal fun transcriptRuns(source: String): List<NessieRichRun> = buildList {
    var cursor = 0
    for (match in inline.findAll(source)) {
        if (match.range.first > cursor) add(NessieRichRun(source.substring(cursor, match.range.first)))
        val token = match.value
        val label = match.groupValues[3]
        val target = match.groupValues[4].ifEmpty { token.trimEnd('.', ',', '!', ';', ')') }
        when {
            token.startsWith('\\') -> add(NessieRichRun(token.drop(1)))
            match.groupValues[1].isNotEmpty() -> add(NessieRichRun(match.groupValues[2], code = true))
            label.isNotEmpty() || token.startsWith("http") -> {
                if (cardAppPath(target) != null || cardExternalUrl(target) != null) {
                    add(NessieRichRun(label.ifEmpty { target }, target = target))
                    if (label.isEmpty() && target.length < token.length) {
                        add(NessieRichRun(token.substring(target.length)))
                    }
                } else {
                    add(NessieRichRun(token))
                }
            }
            else -> {
                val width = token.takeWhile { it == token.first() }.length
                add(NessieRichRun(
                    token.drop(width).dropLast(width),
                    bold = width >= 2 && token.first() != '~',
                    italic = width % 2 == 1,
                    strike = token.first() == '~',
                ))
            }
        }
        cursor = match.range.last + 1
    }
    if (cursor < source.length) add(NessieRichRun(source.substring(cursor)))
}

/** Code never emits links or mentions. An unfinished fence is common in a streaming reply. */
internal fun transcriptParts(source: String, depth: Int = 0): List<TranscriptPart> = buildList {
    if (source.isEmpty()) return@buildList
    val lines = mutableListOf<String>()
    val quotation = mutableListOf<String>()
    fun flushQuote() {
        if (quotation.isEmpty()) return
        val body = quotation.joinToString("\n")
        quotation.clear()
        val inner = transcriptParts(body, depth + 1)
        if (inner.isNotEmpty()) add(TranscriptPart(body, quote = true, children = inner))
    }
    var marker = ""
    var language = ""
    fun flush() {
        if (lines.isEmpty() && marker.isEmpty()) return
        val text = lines.joinToString("\n")
        lines.clear()
        if (marker.isNotEmpty()) {
            add(TranscriptPart(text, code = true, language = language))
            return
        }
        if (text.isBlank()) return
        if (ruleLine.matches(text)) {
            add(TranscriptPart("", rule = true))
            return
        }
        val title = heading.matchEntire(text)?.groupValues?.get(1)
        val task = checkItem.matchEntire(text)
        val item = listItem.matchEntire(text)
        val body = title ?: task?.groupValues?.get(2) ?: item?.groupValues?.get(2) ?: text
        val runs = transcriptRuns(body)
        val rows = if ('|' in body) body.lines().map(::cells) else emptyList()
        val table = if (rows.size >= 2 && rows.first().size in 2..64 && rows[1].all(alignment::matches) &&
            rows.all { it.size == rows.first().size }) listOf(rows.first()) + rows.drop(2) else emptyList()
        val columns = if (table.isEmpty()) emptyList() else rows[1].map {
            when {
                !it.endsWith(':') -> TranscriptColumn.Start
                it.startsWith(':') -> TranscriptColumn.Center
                else -> TranscriptColumn.End
            }
        }
        val listMarker = item?.groupValues?.get(1)
        add(TranscriptPart(
            runs.joinToString("") { it.text }, heading = title != null,
            strong = runs.singleOrNull()?.bold == true, runs = runs,
            checked = task?.groupValues?.get(1)?.equals("x", true),
            marker = listMarker?.let { if (it.length == 1) "•" else it },
            indent = (text.length - text.trimStart(' ').length).div(2).coerceAtMost(4),
            table = table, columns = columns,
        ))
    }
    for (line in source.lineSequence()) {
        val quote = if (marker.isEmpty() && depth < 6) quoted.matchEntire(line) else null
        if (quote != null) {
            flush()
            quotation.add(quote.groupValues[1])
            continue
        }
        flushQuote()
        val delimiter = fence.matchEntire(line)
        if (marker.isNotEmpty()) {
            if (delimiter != null && delimiter.groupValues[1].startsWith(marker) && delimiter.groupValues[2].isBlank()) {
                flush()
                marker = ""
            } else lines.add(line)
        } else if (delimiter != null) {
            flush()
            marker = delimiter.groupValues[1]
            language = delimiter.groupValues[2].trim().takeWhile { !it.isWhitespace() }
        } else if (line.isBlank()) {
            flush()
        } else if (heading.matches(line) || listItem.matches(line) || ruleLine.matches(line)) {
            flush()
            lines.add(line)
            flush()
        } else {
            if (lines.isNotEmpty() && ('|' in lines.last()) != ('|' in line)) flush()
            lines.add(line)
        }
    }
    flushQuote()
    flush()
}

@Composable
internal fun TranscriptText(session: PageSession, content: String) {
    val handler = LocalUriHandler.current
    val parts = remember(content) { transcriptParts(content) }
    val openLink: (String) -> Unit = { url ->
        if (session.active()) {
            if (url.startsWith("/")) session.open(url) else runCatching { handler.openUri(url) }
        }
    }
    TranscriptBlocks(parts, openLink)
}

@Composable
private fun TranscriptBlocks(parts: List<TranscriptPart>, openLink: (String) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
        for (part in parts) {
            when {
                part.code -> {
                    if (part.language.isNotEmpty()) NessieText(part.language, role = NessieTextRole.Caption)
                    NessieCodeBlock(part.text, wraps = false)
                }
                part.rule -> NessieDivider()
                part.quote -> NessieInset { TranscriptBlocks(part.children, openLink) }
                part.marker != null -> Row(
                    Modifier.padding(start = NessieSpace.s12 * part.indent),
                    horizontalArrangement = Arrangement.spacedBy(NessieSpace.s6),
                ) {
                    val checked = part.checked
                    if (checked == null) {
                        NessieText(part.marker)
                    } else {
                        NessieIcon(
                            if (checked) NessieIconName.CheckboxOn else NessieIconName.CheckboxOff,
                            modifier = Modifier.semantics { toggleableState = ToggleableState(checked) },
                        )
                    }
                    NessieRichText(part.runs, Modifier.weight(1f), selectable = true, onLink = openLink)
                }
                part.table.isNotEmpty() -> TranscriptTable(part, openLink)
                else -> NessieRichText(
                    part.runs,
                    role = if (part.heading) NessieTextRole.Heading else NessieTextRole.Body,
                    isHeading = part.heading,
                    selectable = true,
                    onLink = openLink,
                )
            }
        }
    }
}

@Composable
private fun TranscriptTable(part: TranscriptPart, openLink: (String) -> Unit) {
    val cells = remember(part.table) { part.table.map { row -> row.map(::transcriptRuns) } }
    BoxWithConstraints {
        val minimum = NessieSize.touchTarget * 2 * part.columns.size
        val width = if (constraints.hasBoundedWidth) maxOf(maxWidth, minimum) else minimum
        NessieSection(Modifier.horizontalScroll(rememberScrollState()).width(width)) {
            for ((index, row) in cells.withIndex()) {
                Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
                    for ((column, cell) in row.withIndex()) {
                        val alignment = when (part.columns[column]) {
                            TranscriptColumn.Start -> Alignment.Start
                            TranscriptColumn.Center -> Alignment.CenterHorizontally
                            TranscriptColumn.End -> Alignment.End
                        }
                        NessieRichText(
                            cell, Modifier.weight(1f).wrapContentWidth(alignment),
                            role = if (index == 0) NessieTextRole.BodyStrong else NessieTextRole.Body,
                            selectable = true, onLink = openLink,
                        )
                    }
                }
            }
        }
    }
}

@Composable
internal fun TranscriptMentions(
    session: PageSession, route: ConversationRoute, message: JSONObject,
    agents: List<JSONObject>, people: Map<String, JSONObject>,
) {
    if (message.text("editedAt").isNotEmpty()) return
    val mentions = message.obj("metadata").optJSONObject("mentions") ?: return
    val peopleIds = mentions.cardStrings("userIds").toSet()
    val agentIds = mentions.cardStrings("agentIds").toSet()
    if (peopleIds.isEmpty() && agentIds.isEmpty()) return
    val content = message.text("content")
    val prose = remember(content) {
        transcriptParts(content).filterNot { it.code }.joinToString("\n") {
            it.runs.joinToString("") { run -> if (run.code) " " else run.text }
        }
    }
    val targets = peopleIds.mapNotNull { people[it] }.map { it to false } +
        agents.filter { it.id in agentIds }.map { it to true }
    for ((identity, agent) in targets) {
        val name = identity.text("mentionName").ifBlank { identity.conversationLabel() }
        if (!conversationContainsMention(prose, name)) continue
        var open by remember(identity.id, agent) { mutableStateOf(false) }
        NessieLink("@$name", onClick = { open = true })
        if (open) ConversationAuthor(session, route, identity, identity.takeIf { agent }, name, { open = false })
    }
}
