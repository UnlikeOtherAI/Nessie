package works.nessie.chat

import androidx.compose.runtime.*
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
    val links: List<String> = emptyList(),
    val linkLabels: List<String> = emptyList(),
    val checked: Boolean? = null,
    val quote: Boolean = false,
    val rule: Boolean = false,
    val table: List<List<String>> = emptyList(),
)

private val checkItem = Regex("""^ {0,3}[-*+] +\[( |x|X)]\s+(.+)$""")
private val quoted = Regex("""^ {0,3}> ?(.*)$""")
private val ruleLine = Regex("""^ {0,3}(-{3,}|\*{3,}|_{3,})\s*$""")
private val alignment = Regex(""":?-{3,}:?""")
private val cellBoundary = Regex("""(?<!\\)\|""")
private fun cells(line: String): List<String> =
    line.trim().removePrefix("|").removeSuffix("|").split(cellBoundary).map { it.trim().replace("\\|", "|") }

private val fence = Regex("""^ {0,3}(`{3,}|~{3,})(.*)$""")
private val heading = Regex("""^ {0,3}#{1,6}[ \t]+(.+)$""")
private val inline = Regex("""`[^`\n]*`|\[([^\[\]\n]{1,500})\]\(([^()\s]{1,2048})\)|https?://[^\s<>`]+""")

/** Code never emits links or mentions. An unfinished fence is common in a streaming reply. */
internal fun transcriptParts(source: String): List<TranscriptPart> = buildList {
    if (source.isEmpty()) return@buildList
    val lines = mutableListOf<String>()
    var marker = ""
    fun flush() {
        if (lines.isEmpty()) return
        val text = lines.joinToString("\n")
        lines.clear()
        if (marker.isNotEmpty()) {
            add(TranscriptPart(text, code = true))
            return
        }
        if (text.isBlank()) return
        if (ruleLine.matches(text)) {
            add(TranscriptPart("", rule = true))
            return
        }
        val title = heading.matchEntire(text)?.groupValues?.get(1)
        val task = checkItem.matchEntire(text)
        val quote = quoted.matchEntire(text)?.groupValues?.get(1)
        val strong = text.length > 4 && text.startsWith("**") && text.endsWith("**") &&
            text.indexOf("**", 2) == text.length - 2
        val body = title ?: task?.groupValues?.get(2) ?: quote ?: if (strong) text.drop(2).dropLast(2) else text
        val links = linkedSetOf<Pair<String, String>>()
        val display = inline.replace(body) { match ->
            val token = match.value
            if (token.startsWith('`')) return@replace token
            val target = if (token.startsWith('[')) match.groupValues[2] else token.trimEnd('.', ',', '!', ';', ')')
            if (cardAppPath(target) != null || cardExternalUrl(target) != null) {
                val label = match.groupValues[1].ifBlank { target }
                links.add(target to label)
                if (token.startsWith('[')) return@replace label
            }
            token
        }
        val rows = if ('|' in display) display.lines().map(::cells) else emptyList()
        val table = if (rows.size >= 3 && rows.first().size > 1 && rows[1].all(alignment::matches) &&
            rows.all { it.size == rows.first().size }) listOf(rows.first()) + rows.drop(2) else emptyList()
        add(TranscriptPart(display, heading = title != null, strong = strong,
            links = links.map { it.first }, linkLabels = links.map { it.second },
            checked = task?.groupValues?.get(1)?.equals("x", true), quote = quote != null, table = table))
    }
    for (line in source.lineSequence()) {
        val delimiter = fence.matchEntire(line)
        if (marker.isNotEmpty()) {
            if (delimiter != null && delimiter.groupValues[1].startsWith(marker) && delimiter.groupValues[2].isBlank()) {
                flush()
                marker = ""
            } else lines.add(line)
        } else if (delimiter != null) {
            flush()
            marker = delimiter.groupValues[1]
        } else if (line.isBlank()) {
            flush()
        } else if (heading.matches(line) || checkItem.matches(line) || quoted.matches(line) || ruleLine.matches(line)) {
            flush()
            lines.add(line)
            flush()
        } else {
            if (lines.isNotEmpty() && ('|' in lines.last()) != ('|' in line)) flush()
            lines.add(line)
        }
    }
    flush()
}

@Composable
internal fun TranscriptText(session: PageSession, content: String) {
    val handler = LocalUriHandler.current
    val parts = remember(content) { transcriptParts(content) }
    for (part in parts) {
        when {
            part.code -> NessieCodeBlock(part.text, wraps = false)
            part.rule -> NessieDivider()
            part.quote -> NessieInset { NessieText(part.text, selectable = true) }
            part.checked != null -> NessieListRow(part.text, titleLines = Int.MAX_VALUE,
                modifier = Modifier.semantics { toggleableState = ToggleableState(part.checked) },
                leading = NessieRowLeading.Icon(if (part.checked) NessieIconName.CheckboxOn else NessieIconName.CheckboxOff))
            part.table.isNotEmpty() -> NessieSection {
                val header = part.table.first()
                for (row in part.table.drop(1)) {
                    NessieDataRow(row.first(), subtitle = header.first(),
                        cells = header.drop(1).zip(row.drop(1)) { label, value -> NessieDataCell(label, value) })
                }
            }
            else -> NessieText(part.text, role = when {
                part.heading -> NessieTextRole.Heading
                part.strong -> NessieTextRole.BodyStrong
                else -> NessieTextRole.Body
            }, isHeading = part.heading, selectable = true)
        }
        for ((url, label) in part.links.zip(part.linkLabels)) {
            // Show the destination even when a message supplied a different link label.
            NessieLink(if (label == url) url else "$label · $url", onClick = {
                if (session.active()) {
                    if (url.startsWith("/")) session.open(url) else runCatching { handler.openUri(url) }
                }
            })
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
            inline.replace(it.text, " ")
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
