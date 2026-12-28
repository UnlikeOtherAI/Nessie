package works.nessie.chat

import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** How one coding session stands and where it belongs, as the head of the web's watch screen says it. */
@Composable
internal fun DevSessionHeader(session: PageSession, data: JSONObject) {
    val item = data.obj("session")
    val online = data.optBoolean("online")
    val computer = data.text("executorLabel").ifEmpty { session.dev("chat.remoteComputer") }
    val program = DevSessionNotice.program(item.text("agent"))
    val status = item.text("status")
    val pending = item.optJSONObject("pending")
    if (status.isNotEmpty()) {
        // What it waits on its owner for says more than "working".
        if (online && pending != null) {
            val answerable = pending.optBoolean("answerable")
            NessiePill(
                if (answerable) session.dev("row.pending." + pending.text("kind"))
                else session.dev("row.pendingElsewhere", "program" to program),
                tone = if (answerable && data.optBoolean("canInteract")) NessieTone.Warning else NessieTone.Neutral)
        } else if (online || pending == null) NessiePill(
            session.dev("statusSentences.session.$status.label"),
            tone = when (status) {
                "failed" -> NessieTone.Danger
                "interrupted" -> NessieTone.Warning
                "waiting_for_input" -> NessieTone.Info
                "working" -> NessieTone.Accent
                else -> NessieTone.Neutral
            })
    }
    CardText(session.dev(if (online) "chat.connected" else "chat.disconnected", "computer" to computer))
    if (item.length() > 0) CardText(devDetails(
        session.dev("watch.facts", "folder" to item.text("root"), "program" to program),
        if (item.text("origin") == "external") session.dev("watch.existing") else ""))
    if (data.optInt("transcriptVersion") != 2) return
    // The pull request or branch, the model and when the turn started; told only by a streaming computer.
    val request = item.text("pullRequest").takeIf { it.startsWith("https://") }.orEmpty()
    if (request.isNotEmpty()) {
        CardLink(session, session.dev("chat.transcript.pullRequest", "number" to request.substringAfterLast('/')),
            request)
    }
    val since = item.text("workingSince")
    val facts = devDetails(
        if (request.isEmpty()) item.text("branch") else "", item.text("model"),
        if (since.isEmpty()) "" else session.dev("chat.transcript.startedAt", "when" to session.copy.date(since)))
    if (facts.isNotEmpty()) CardText(facts)
}

/** One line of a coding session's conversation: words as Markdown, a tool folded under its name. */
@Composable
internal fun DevTranscriptEntry(
    session: PageSession, kind: String, role: String, name: String, text: String, at: String, turn: Int = 0,
) {
    when (kind) {
        "turn_started", "turn_ended" -> NessieText(
            session.dev("chat.transcript.$kind", "turn" to turn), role = NessieTextRole.Caption)
        "message", "text", "" -> DevT3Message(session, text, at, role == "user", "", channel = true)
        else -> {
            var expanded by remember { mutableStateOf(false) }
            NessieDisclosure(devDetails(session.devWord("chat.part", kind), name), expanded, { expanded = it }) {
                SelectionContainer { NessieText(text, role = NessieTextRole.Mono) }
            }
        }
    }
}
