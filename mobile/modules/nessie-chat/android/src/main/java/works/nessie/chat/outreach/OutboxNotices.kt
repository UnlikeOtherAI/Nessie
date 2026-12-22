package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import org.json.JSONObject
import works.nessie.ui.*

/** What a person has to know before reading on: that it failed, changed, is on its way or is not theirs
 * to change. A message that simply waits to be reviewed says nothing. */
@Composable
internal fun OutboxNotices(
    session: PageSession, edit: OutboxEdit, problem: String?, cannotSend: Boolean,
    retry: () -> Unit, perform: (String) -> Unit,
) {
    fun label(key: String) = outreachCopy(session, key)
    val item = edit.item
    val status = item.text("status")
    val canChange = item.optBoolean("canChange")
    val stale = item.text("staleFollowupConversationId")
    val conflict = edit.conflict
    val quiet = problem == null && conflict == null && canChange && stale.isEmpty() && !cannotSend &&
        status == "to_review" && item.isNull("failure")
    if (quiet) return
    NessiePageMargin(Modifier.padding(bottom = NessieSpace.s8)) {
        Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
            if (problem != null) NessieNotice(problem, tone = NessieTone.Danger) {
                NessieLink(label("r.actions.retry"), retry)
            }
            if (conflict != null) OutboxConflict(session, edit, conflict, status == "to_review" && canChange)
            if (!canChange) NessieNotice(label("b.notice.readOnly"), tone = NessieTone.Neutral)
            if (stale.isNotEmpty()) NessieNotice(label("b.followup.stale"), tone = NessieTone.Warning) {
                OutboxConversation(session, stale)
            }
            if (status == "to_review" && !item.isNull("failure")) {
                NessieNotice(label("b.failure." + item.obj("failure").text("code")), tone = NessieTone.Danger)
            }
            if (cannotSend) NessieNotice(outreachCopy(session, "b.notice.cannotSend", "from" to item.text("from")),
                tone = NessieTone.Neutral)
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
        "scheduled" -> NessieNotice(outreachCopy(session, "b.notice.scheduledReadOnly",
            "when" to session.copy.date(item.obj("scheduled").text("at")), "by" to item.obj("scheduled").text("by"))) {
            if (canChange) NessieLink(label("b.actions.unschedule"), { perform("unschedule") })
        }
        "with_agent" -> NessieNotice(item.obj("sentBack").text("note"), title = label("b.views.with_agent")) {
            if (canChange) NessieLink(label("b.actions.takeBack"), { perform("restore") })
        }
        "skipped" -> NessieNotice(label("b.views.skipped"), tone = NessieTone.Neutral) {
            if (canChange) NessieLink(label("b.actions.restore"), { perform("restore") })
        }
        "sent" -> NessieNotice(outboxDelivery(session, item), tone = NessieTone.Success) {
            OutboxConversation(session, item.obj("sent").text("conversationId"))
        }
    }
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
            val value = words[key] as? String
            if (!value.isNullOrEmpty()) NessieText(value, selectable = true)
        }
        NessieButtonRow {
            if (canReapply) NessieButton(label("b.history.reapply"), edit::reapply, size = NessieButtonSize.Compact)
            NessieButton(label("b.history.discard"), edit::discard, variant = NessieButtonVariant.Plain,
                size = NessieButtonSize.Compact)
        }
    }
}
