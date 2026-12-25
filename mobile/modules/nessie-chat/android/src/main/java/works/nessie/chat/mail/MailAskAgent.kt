package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.*
import java.util.UUID
import org.json.JSONObject
import works.nessie.ui.*

/** What the person is looking at when they ask about their mail: a conversation, a folder or every inbox. */
internal data class MailQuestion(
    val mailbox: String = "", val source: String = "", val folder: String? = null, val thread: String? = null,
    val subject: String = "",
) {
    /** The words that tell the assistant where the question comes from. */
    fun summary(allInboxes: String) =
        if (mailbox.isEmpty()) allInboxes else "$mailbox ($source · ${folder.orEmpty().ifEmpty { "INBOX" }})"

    fun message(question: String, allInboxes: String): String {
        val place = summary(allInboxes)
        return question + "\n\n[" + (if (thread == null) place else "$place · ${subject.ifEmpty { thread }}") + "]"
    }
}

private val mailStarters = listOf("summarise", "draftReply", "actionItems", "checkCalendar")

/** A question whose answer never came. Asking the same again carries its id, so it is not asked twice. */
private class MailAsked(val channel: String, val message: String) {
    val id: String = UUID.randomUUID().toString()
}

/** Starts a conversation with the person's own assistant about the mail on screen. */
@Composable
internal fun MailAskAgent(session: PageSession, about: MailQuestion, close: () -> Unit) {
    val actions = rememberActions()
    val busy = actions.busy != null
    val everything = session.mail("inbox.allInboxes")
    var question by remember { mutableStateOf("") }
    var asked by remember { mutableStateOf<MailAsked?>(null) }
    HoldLaunchPush(session, true)
    fun ask(words: String) {
        if (words.isEmpty()) return
        var sending = false
        actions.submitRecovering("ask", { error ->
            if (sending && error.refusedForGood && (error as? PageFailure)?.code != "HTTP_401") asked = null
            session.mailFailure(error, "help.assistantFailed")
        }) {
            val route = "/api/v1/messaging/personal-assistant"
            var assistant = session.page(route).obj("data")
            if (assistant.obj("agent").id.isEmpty() || assistant.obj("channel").id.isEmpty()) {
                assistant = session.post("$route/bootstrap", JSONObject())
            }
            val agent = assistant.obj("agent").id
            val channel = assistant.obj("channel").id
            if (agent.isEmpty() || channel.isEmpty()) throw PageFailure("ASSISTANT_UNAVAILABLE")
            val message = about.message(words, everything)
            val request = asked?.takeIf { it.channel == channel && it.message == message }
                ?: MailAsked(channel, message).also { asked = it }
            sending = true
            val conversation = session.post("/api/v1/agents/${segment(agent)}/conversations", JSONObject()
                .put("channelId", channel).put("message", message).put("clientMessageId", request.id))
                .obj("conversation")
            asked = null
            close()
            val room = conversation.obj("channel").id.ifEmpty { channel }
            if (conversation.id.isNotEmpty()) ConversationArrival.expect(conversation.id)
            session.open("/channels/" + segment(room) +
                (if (conversation.id.isEmpty()) "" else "/threads/" + segment(conversation.id)))
        }
    }
    NessieSheet(session.mail("help.askAgent"), true, { if (!busy) close() }, size = NessieSheetSize.Large) {
        NessiePageMargin {
            NessieInset {
                NessieText(about.summary(everything), role = NessieTextRole.LabelStrong)
                if (about.subject.isNotEmpty()) NessieText(about.subject, role = NessieTextRole.Footnote,
                    color = NessieColorRole.InkMuted, maxLines = 2)
            }
        }
        actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
        NessiePageMargin {
            Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
                NessieText(session.mail("help.startersLabel"), role = NessieTextRole.Footnote,
                    color = NessieColorRole.InkMuted)
                for (key in mailStarters) {
                    val words = session.mail("help.starters.$key")
                    NessieButton(words, { ask(words) }, size = NessieButtonSize.Compact, enabled = !busy)
                }
            }
        }
        NessiePageMargin {
            NessieTextArea(question, { question = it.take(20_000) }, session.mail("help.askPlaceholder"),
                enabled = !busy)
        }
        NessiePageMargin {
            NessieButton(session.mail(if (busy) "help.openingAssistant" else "help.askAgent"),
                { ask(question.trim()) }, icon = NessieIconName.Sparkles, variant = NessieButtonVariant.Primary,
                fullWidth = true, isLoading = busy, enabled = question.isNotBlank() && !busy)
        }
    }
}
