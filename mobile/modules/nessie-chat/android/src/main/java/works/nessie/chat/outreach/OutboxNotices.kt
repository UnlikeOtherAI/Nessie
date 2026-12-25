package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import org.json.JSONObject
import works.nessie.ui.*

/** What a person has to know before reading on: that it failed, changed, is on its way or is not theirs
 * to change. A message that simply waits to be reviewed says nothing. */
@Composable
internal fun OutboxNotices(
    session: PageSession, edit: OutboxEdit, problem: String?, cannotSend: Boolean,
    justSent: String, retry: () -> Unit, perform: (String) -> Unit,
) {
    fun label(key: String) = outreachCopy(session, key)
    val item = edit.item
    val status = item.text("status")
    val canChange = item.optBoolean("canChange")
    val stale = item.text("staleFollowupConversationId")
    val conflict = edit.conflict
    val suggested = parseTime(item.text("suggestedSendAt"))?.takeIf {
        status == "to_review" && !item.isNull("agent") && it.after(java.util.Date())
    }
    val quiet = justSent.isEmpty() && suggested == null && problem == null && conflict == null && canChange &&
        stale.isEmpty() && !cannotSend && status == "to_review" && item.isNull("failure")
    if (quiet) return
    NessiePageMargin(Modifier.padding(bottom = NessieSpace.s8)) {
        Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
            if (problem != null) NessieNotice(problem, tone = NessieTone.Danger) {
                NessieLink(label("r.actions.retry"), retry)
            }
            if (justSent.isNotEmpty()) NessieNotice(outreachCopy(session, "b.notice.justSent", "name" to justSent,
                "next" to item.obj("recipient").clientMarketingLabel()), tone = NessieTone.Success)
            if (conflict != null) OutboxConflict(session, edit, conflict, status == "to_review" && canChange)
            if (!canChange) NessieNotice(label("b.notice.readOnly"), tone = NessieTone.Neutral)
            if (stale.isNotEmpty()) NessieNotice(label("b.followup.stale"), tone = NessieTone.Warning) {
                OutboxConversation(session, stale)
            }
            if (status == "to_review" && !item.isNull("failure")) {
                val failure = item.obj("failure")
                val notSent = outreachCopy(session, "b.notice.notSent", "time" to session.copy.date(failure.text("at")))
                NessieNotice(notSent + " " + label("b.failure." + failure.text("code")), tone = NessieTone.Danger)
            }
            if (cannotSend) NessieNotice(outreachCopy(session, "b.notice.cannotSend", "from" to item.text("from")),
                tone = NessieTone.Neutral)
            if (suggested != null) NessieNotice(outreachCopy(session, "b.notice.suggested",
                "agent" to item.obj("agent").text("name"), "when" to session.copy.date(item.text("suggestedSendAt"))))
            OutboxState(session, item, status, canChange, perform)
        }
    }
}

@Composable
private fun OutboxState(
    session: PageSession, item: JSONObject, status: String, canChange: Boolean, perform: (String) -> Unit,
) {
    fun label(key: String) = outreachCopy(session, key)
    when (status) {
        "sending" -> NessieSpinner(label = label("b.notice.sending"))
        "scheduled" -> NessieNotice(outreachCopy(session,
            if (canChange) "b.notice.scheduled" else "b.notice.scheduledReadOnly",
            "when" to session.copy.date(item.obj("scheduled").text("at")),
            "by" to someone(session, item.obj("scheduled")))) {
            if (canChange) NessieLink(label("b.actions.unschedule"), { perform("unschedule") })
        }
        "with_agent" -> NessieNotice(outboxWithAgent(session, item), title = label("b.views.with_agent")) {
            if (canChange) NessieLink(label("b.actions.takeBack"), { perform("restore") })
        }
        "skipped" -> NessieNotice(if (item.isNull("skipped")) label("b.views.skipped") else outreachCopy(session,
            "b.notice.skipped", "by" to someone(session, item.obj("skipped")),
            "time" to session.copy.date(item.obj("skipped").text("at"))), tone = NessieTone.Neutral) {
            if (canChange) NessieLink(label("b.actions.restore"), { perform("restore") })
        }
        "sent" -> NessieNotice(outboxSentLine(session, item), tone = NessieTone.Success) {
            OutboxConversation(session, item.obj("sent").text("conversationId"))
        }
    }
}

private fun someone(session: PageSession, event: JSONObject) =
    event.text("by").ifEmpty { outreachCopy(session, "b.notice.someone") }

private fun outboxWithAgent(session: PageSession, item: JSONObject): String {
    val back = item.obj("sentBack")
    val note = "“" + back.text("note") + "”"
    if (item.isNull("agent")) return note
    return outreachCopy(session, "b.notice.withAgent", "agent" to item.obj("agent").text("name"),
        "by" to someone(session, back), "time" to session.copy.date(back.text("at"))) + "\n" + note
}

private fun outboxSentLine(session: PageSession, item: JSONObject): String {
    if (item.isNull("sent")) return outboxDelivery(session, item)
    val sent = item.obj("sent")
    val line = outreachCopy(session, "b.notice.sent", "by" to someone(session, sent),
        "time" to session.copy.date(sent.text("at")))
    return if (item.text("channel") == "email") line + "\n" + outboxDelivery(session, item) else line
}

private fun outboxDelivery(session: PageSession, item: JSONObject): String {
    fun label(key: String) = outreachCopy(session, key)
    if (item.text("channel") != "email") return label("b.views.sent")
    val opened = item.text("firstOpenedAt")
    return label("b.tracking." + item.text("deliveryReport").ifEmpty { "sent" }) + "\n" + when {
        opened.isNotEmpty() -> outreachCopy(session, "b.tracking.loaded", "time" to session.copy.date(opened))
        item.optBoolean("pixelIssued") -> label("b.tracking.pending")
        else -> label("b.tracking.off")
    }
}

@Composable
private fun OutboxConversation(session: PageSession, id: String) {
    if (id.isNotEmpty()) NessieLink(outreachCopy(session, "b.notice.openConversation"), {
        session.open("/comms/conversations/${segment(id)}")
    })
}

@Composable
private fun OutboxConflict(session: PageSession, edit: OutboxEdit, words: Map<String, Any>, canReapply: Boolean) {
    fun label(key: String) = outreachCopy(session, key)
    NessieNotice(label("b.history.compare"), title = label("b.history.local"), tone = NessieTone.Warning) {
        for (key in listOf("to", "cc", "subject", "body")) {
            val mine = words[key] as? String ?: ""
            val theirs = edit.text(key)
            if (mine != theirs) {
                DocsComparison(session, remember(mine, theirs) { DocsVersionDiff.changes(theirs, mine) })
            }
        }
        NessieButtonRow {
            if (canReapply) NessieButton(label("b.history.reapply"), edit::reapply, size = NessieButtonSize.Compact)
            NessieButton(label("b.history.discard"), edit::discard, variant = NessieButtonVariant.Plain,
                size = NessieButtonSize.Compact)
        }
    }
}
