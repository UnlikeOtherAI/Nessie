package works.nessie.chat

import android.net.Uri
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalUriHandler
import java.util.Date
import org.json.JSONObject
import works.nessie.ui.*

/** What the reader opens over the message, one at a time. */
internal enum class OutboxPanel(val title: String) {
    Schedule("b.schedule.confirm"),
    SendBack("b.sendBack.submit"),
    History("b.history.title"),
    Reasons("b.brief.title"),
    Signature("s.library.myChoice"),
    Sender("b.brief.from"),
}

internal const val SCHEDULE_LIMIT_MS = 90 * 86_400_000L

/** When the message goes. It opens on the time the agent suggested, if that is still ahead. */
@Composable
internal fun OutboxSchedulePanel(session: PageSession, item: JSONObject, date: Date, change: (Date) -> Unit) {
    val suggested = parseTime(item.text("suggestedSendAt"))
    NessiePageMargin {
        if (suggested != null && suggested.after(Date())) NessieText(outreachCopy(session, "b.notice.suggested",
            "when" to session.copy.date(item.text("suggestedSendAt")), "agent" to item.obj("agent").clientMarketingLabel()),
            role = NessieTextRole.Label, color = NessieColorRole.InkMuted)
        LocalDateTimeRow(session.copy, outreachCopy(session, "b.schedule.when"), date, change,
            mode = NessieDateMode.DateTime, min = Date(), max = Date(System.currentTimeMillis() + SCHEDULE_LIMIT_MS))
    }
}

/** `others` is how many more messages of the same request still wait. */
@Composable
internal fun OutboxSendBackPanel(
    session: PageSession, note: String, changeNote: (String) -> Unit, others: Int, every: Boolean, changeEvery: (Boolean) -> Unit,
) {
    val label = outreachCopy(session, "b.sendBack.note")
    NessiePageMargin { NessieFormField(label) { NessieTextArea(note, changeNote, label) } }
    if (others > 0) NessieSwitchRow(outreachCopy(session,
        if (others == 1) "b.sendBack.every_one" else "b.sendBack.every_other", "count" to others), every, changeEvery)
}

/** Send answers with this when the message goes from an address this person does not answer on. */
@Composable
internal fun OutboxSenderPanel(session: PageSession, from: String, senders: List<JSONObject>, choose: (String) -> Unit) {
    NessiePageMargin { NessieText(outreachCopy(session, "b.notice.chooseSender", "from" to from)) }
    Column { for (row in senders) NessieChoiceRow(row.text("address"), isSelected = false, { choose(row.id) }) }
}

/** Why the agent prepared the message: its reason, what it found and where. */
@Composable
internal fun OutboxReasonsPanel(session: PageSession, item: JSONObject, open: (String) -> Unit) {
    val browser = LocalUriHandler.current
    for (words in listOf(item.text("reason")) + item.rows("findings").map { it.text("text") }) {
        if (words.isNotBlank()) NessiePageMargin { NessieText(words, selectable = true) }
    }
    Column {
        for (evidence in item.rows("evidence")) {
            val link = evidence.text("href")
            val follow: (() -> Unit)? = when {
                link.startsWith("/") && !link.startsWith("//") -> ({ open(link) })
                Uri.parse(link).scheme == "https" -> ({ runCatching { browser.openUri(link) } })
                else -> null
            }
            NessieListRow(evidence.clientMarketingLabel(), subtitle = evidence.text("detail").ifEmpty { null },
                leading = NessieRowLeading.Icon(NessieIconName.Link),
                accessory = if (follow == null) null else NessieRowAccessory.Chevron, onClick = follow)
        }
    }
}

@Composable
internal fun OutboxSignaturePanel(session: PageSession, signature: ComposerSignature, done: () -> Unit) {
    fun choose(id: String) {
        if (signature.idle) signature.choose(id)
        done()
    }
    Column {
        NessieChoiceRow(outreachCopy(session, "s.library.default"), signature.chosen.isEmpty(), { choose("") })
        for (template in signature.choices) {
            NessieChoiceRow(template.clientMarketingLabel(), signature.chosen == template.id, { choose(template.id) })
        }
    }
}

/** The saved versions of a message, newest first. One opens in place to show what it said. */
@Composable
internal fun OutboxVersions(session: PageSession, path: String) {
    val failure = session.copy("Could not load this message.")
    val fields = listOf("to" to "b.brief.to", "cc" to "b.brief.cc", "subject" to "b.message.subject", "body" to "b.message.body")
    var before by remember(path) { mutableIntStateOf(0) }
    var older by remember(path) { mutableStateOf(emptyList<JSONObject>()) }
    var opened by remember(path) { mutableIntStateOf(0) }
    var attempt by remember { mutableIntStateOf(0) }
    val read = readPage(path to before, attempt) {
        session.get(clientMarketingQuery("$path/versions", "before" to if (before > 0) "$before" else ""))
    }
    val versions = (older + read.value?.rows("versions").orEmpty()).distinctBy { it.optInt("version") }
    Column {
        for (row in versions) {
            val number = row.optInt("version")
            NessieDisclosure(outreachCopy(session, "b.history.version", "version" to number), opened == number,
                { opened = if (it) number else 0 },
                detail = listOf(row.text("authorName"), session.copy.date(row.text("savedAt")))
                    .filter(String::isNotEmpty).joinToString(" · ")) {
                val saved = readPage(path to number, attempt) { session.get("$path/versions/$number") }
                val words = saved.value
                if (words != null) for ((field, label) in fields) {
                    if (words.text(field).isNotEmpty()) NessieValueRow(outreachCopy(session, label), words.text(field))
                } else if (saved.failed) NessieErrorState(failure, layout = NessieStateLayout.Inline, onRetry = { attempt++ })
                else NessieSpinner()
            }
        }
        val next = read.value?.optInt("nextBefore") ?: 0
        NessieLoadMore(when {
            read.failed -> NessiePagingState.Failed(failure)
            read.loading -> NessiePagingState.Loading
            next > 0 -> NessiePagingState.More
            else -> NessiePagingState.Finished
        }, { if (read.failed) attempt++ else { older = versions; before = next } },
            title = outreachCopy(session, "b.history.older"))
    }
}
