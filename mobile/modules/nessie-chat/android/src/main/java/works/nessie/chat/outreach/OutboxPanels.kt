package works.nessie.chat

import android.content.Context
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import java.util.Date
import org.json.JSONObject
import works.nessie.ui.*

/** What the reader opens over the message, one at a time. */
internal enum class OutboxPanel(val title: String) {
    Schedule("b.schedule.confirm"),
    SendBack("b.sendBack.submit"),
    Sender("b.brief.from"),
}

internal const val SCHEDULE_LIMIT_MS = 90 * 86_400_000L
private const val OUTBOX_FOLDS_KEY = "nessie.comms.outboxFoldsClosed"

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

/** Inline bottom context under an Outbox email: revision history, agent reasoning,
 * findings with source attribution, and tappable evidence/sources. */
@Composable
internal fun OutboxContextSection(session: PageSession, item: JSONObject, path: String, open: (String) -> Unit) {
    val browser = LocalUriHandler.current
    val status = item.text("status")
    val agent = item.obj("agent")
    val hasAgent = !item.isNull("agent")
    val agentName = if (hasAgent) agent.clientMarketingLabel() else ""
    val rewriteNote = if (item.optBoolean("rewritten") && hasAgent && !item.isNull("sentBack")) {
        item.obj("sentBack").text("note")
    } else ""
    val version = item.optInt("contentVersion", 1).coerceAtLeast(1)
    val hasHistory = rewriteNote.isNotEmpty() || version > 1 || status in listOf("scheduled", "sending", "sent")
    val reason = item.text("reason")
    val findings = item.rows("findings")
    val evidence = item.rows("evidence")
    val hasContext = hasAgent || reason.isNotEmpty() || findings.isNotEmpty() || evidence.isNotEmpty()
    if (!hasHistory && !hasContext) return

    var historyOpen by remember(item.id) { mutableStateOf(false) }
    // The reasoning parts this device keeps folded (`outbox-folds.ts`); none at first.
    val context = LocalContext.current
    val folds = remember { context.getSharedPreferences(OUTBOX_FOLDS_KEY, Context.MODE_PRIVATE) }
    var closedFolds by remember(item.id) {
        mutableStateOf(folds.getStringSet(OUTBOX_FOLDS_KEY, null).orEmpty().toSet())
    }
    fun foldOpen(name: String, open: Boolean) {
        closedFolds = if (open) closedFolds - name else closedFolds + name
        folds.edit().putStringSet(OUTBOX_FOLDS_KEY, closedFolds).apply()
    }
    val evidenceTitles = remember(evidence) {
        evidence.mapNotNull { entry -> entry.id.takeIf(String::isNotEmpty)?.let { it to entry.clientMarketingLabel() } }
            .toMap()
    }
    val preparedTime = item.text("preparedAt").takeIf(String::isNotEmpty)?.let(session.copy::date).orEmpty()
    val channelLabel = outreachCopy(session, "r.channels." + item.text("channel"))
    val preparedSummary = when {
        agentName.isNotEmpty() && preparedTime.isNotEmpty() -> outreachCopy(
            session, "b.reader.via", "agent" to agentName, "channel" to channelLabel, "time" to preparedTime,
        )
        preparedTime.isNotEmpty() -> outreachCopy(
            session, "b.followup.prepared", "channel" to channelLabel, "time" to preparedTime,
        )
        else -> agentName
    }

    Column(Modifier.padding(top = NessieSpace.s24, bottom = NessieSpace.s24)) {
        if (hasHistory) {
            NessieDivider()
            NessieDisclosure(
                title = outreachCopy(session, "b.history.title"),
                isExpanded = historyOpen,
                onToggle = { historyOpen = it },
                detail = "v$version",
            ) {
                Column(
                    Modifier.padding(bottom = NessieSpace.s8),
                    verticalArrangement = Arrangement.spacedBy(NessieSpace.s8),
                ) {
                    if (rewriteNote.isNotEmpty()) {
                        NessiePageMargin {
                            Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s6)) {
                                NessieText(
                                    outreachCopy(session, "b.notice.rewritten", "agent" to agentName),
                                    role = NessieTextRole.Footnote,
                                    color = NessieColorRole.InkMuted,
                                )
                                NessieInset { NessieText(rewriteNote, selectable = true) }
                            }
                        }
                    }
                    OutboxVersions(session, path)
                }
            }
        }
        if (hasContext) {
            NessieDivider()
            Column(
                Modifier.padding(top = NessieSpace.s12, bottom = NessieSpace.s4),
                verticalArrangement = Arrangement.spacedBy(NessieSpace.s4),
            ) {
                NessieSectionHeader(outreachCopy(session, "b.brief.title"))
                if (preparedSummary.isNotEmpty()) {
                    NessiePageMargin {
                        NessieText(preparedSummary, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
                    }
                }
            }
            if (reason.isNotEmpty()) {
                val reasonTitle = if (agentName.isNotEmpty()) {
                    outreachCopy(session, "b.brief.reasonBy", "agent" to agentName)
                } else outreachCopy(session, "b.brief.title")
                NessieDisclosure(
                    reasonTitle,
                    isExpanded = "reason" !in closedFolds,
                    onToggle = { foldOpen("reason", it) },
                ) {
                    NessiePageMargin(Modifier.padding(bottom = NessieSpace.s12)) {
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s12),
                            verticalAlignment = Alignment.Top,
                        ) {
                            if (agentName.isNotEmpty()) NessieAvatar(agentName, size = NessieAvatarSize.Sm)
                            NessieText(reason, Modifier.weight(1f), selectable = true)
                        }
                    }
                }
            }
            if (findings.isNotEmpty()) {
                NessieDisclosure(
                    outreachCopy(session, "b.brief.findings"),
                    isExpanded = "findings" !in closedFolds,
                    onToggle = { foldOpen("findings", it) },
                ) {
                    NessiePageMargin(Modifier.padding(bottom = NessieSpace.s12)) {
                        Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
                            for (finding in findings) {
                                val text = finding.text("text")
                                if (text.isBlank()) continue
                                val sourceTitle = evidenceTitles[finding.text("evidenceId")].orEmpty()
                                Row(
                                    horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
                                    verticalAlignment = Alignment.Top,
                                ) {
                                    NessieIcon(
                                        NessieIconName.Check,
                                        Modifier.padding(top = NessieSpace.s4),
                                        size = NessieIconSize.Sm,
                                        color = NessieColorRole.SuccessText,
                                    )
                                    Column(
                                        Modifier.weight(1f),
                                        verticalArrangement = Arrangement.spacedBy(NessieSpace.s2),
                                    ) {
                                        NessieText(text, selectable = true)
                                        if (sourceTitle.isNotEmpty()) {
                                            NessieText(
                                                outreachCopy(session, "b.brief.source", "title" to sourceTitle),
                                                role = NessieTextRole.Footnote,
                                                color = NessieColorRole.InkMuted,
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
            if (evidence.isNotEmpty()) {
                NessieDisclosure(
                    outreachCopy(session, "b.brief.evidence", "count" to evidence.size),
                    isExpanded = "evidence" !in closedFolds,
                    onToggle = { foldOpen("evidence", it) },
                ) {
                    Column(Modifier.padding(bottom = NessieSpace.s12)) {
                        for (entry in evidence) {
                            val link = entry.text("href")
                            val follow: (() -> Unit)? = when {
                                link.startsWith("/") && !link.startsWith("//") -> ({ open(link) })
                                Uri.parse(link).scheme == "https" -> ({ runCatching { browser.openUri(link) } })
                                else -> null
                            }
                            val kind = entry.text("kind")
                            val kindKey = "b.evidence.kinds.$kind"
                            val kindLabel = if (kind.isNotEmpty()) {
                                outreachCopy(session, kindKey).takeIf { it != kindKey }.orEmpty()
                            } else ""
                            val subtitle = listOf(kindLabel, entry.text("detail"))
                                .filter(String::isNotBlank)
                                .joinToString(" · ")
                                .ifEmpty { null }
                            NessieListRow(
                                title = entry.clientMarketingLabel(),
                                subtitle = subtitle,
                                leading = NessieRowLeading.Icon(outboxEvidenceIcon(kind)),
                                accessory = if (follow == null) null else NessieRowAccessory.Chevron,
                                onClick = follow,
                            )
                        }
                    }
                }
            }
        }
    }
}

private fun outboxEvidenceIcon(kind: String): NessieIconName = when (kind) {
    "conversation" -> NessieIconName.Conversations
    "dashboard" -> NessieIconName.Dashboard
    "document" -> NessieIconName.FileText
    "file" -> NessieIconName.File
    "record" -> NessieIconName.Contacts
    "research" -> NessieIconName.Search
    else -> NessieIconName.Link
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
