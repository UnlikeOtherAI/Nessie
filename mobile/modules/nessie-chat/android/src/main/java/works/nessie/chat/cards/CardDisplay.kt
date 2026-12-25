package works.nessie.chat

import android.net.Uri
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun CardText(
    text: String, role: NessieTextRole = NessieTextRole.Body, color: NessieColorRole = NessieColorRole.Ink,
) {
    if (text.isNotBlank()) NessieText(text, role = role, color = color)
}

/** What an agent wrote: the covering note, a text block or the message's own words, drawn as Markdown. */
@Composable
internal fun CardProse(session: PageSession, text: String) {
    if (text.isNotBlank()) TranscriptText(session, text)
}

@Composable
internal fun CardDisplayPart(card: ConversationCard, part: String) {
    val data = card.data(part)
    val t = card.t
    when (part) {
        "IntegrationResults" -> CardIntegrations(card)
        "SelectedEvidence" -> {
            val selection = data.obj("selection")
            if (selection.text("kind") == "search") {
                val url = cardExternalUrl(selection.text("url"))
                if (url != null) CardLink(card.session, url, url)
            } else {
                val period = listOf(selection.cardScalar("period"), selection.cardScalar("endPeriod"))
                    .filter(String::isNotBlank).joinToString(" – ")
                NessieText(t("Selected period: %@", period))
            }
        }
        "MessageReference" -> CardMessageReference(card, data.text("messageId"))
        "Handoff" -> CardLink(card.session, data.text("targetName") + " · " + t("Continue there"),
            cardChannelLink(data))
        "VoiceCall" -> NessieCard {
            val seconds = data.optLong("durationMs") / 1000
            val duration = "%d:%02d".format(java.util.Locale.ROOT, seconds / 60, seconds % 60)
            NessieCardHeader(t("Voice call"), status = duration)
            if (data.optInt("turnCount") > 0) NessieText(t("Turns: %lld", data.optInt("turnCount")))
            if (data.text("endedFor") == "credits_exhausted") {
                NessieText(t("The call ended because the credits ran out."))
            }
            CardProse(card.session, card.twin)
            val transcript = data.text("transcriptAttachmentId")
            if (cardUuid.matches(transcript)) CardVoiceTranscript(card, transcript, data.optBoolean("partial"))
        }
        "Mail" -> if (cardShowsEmails(data)) CardEmail(card.session, data) else {
            val target = cardMailPath(data)
            val draft = data.text("draftId").takeIf { data.text("source") == "gmail" && data.text("mode") == "compose" }
            when {
                target == null -> Unit
                !draft.isNullOrEmpty() -> MailDraftCard(card.session, data.text("accountId"), draft, target)
                else -> CardLink(card.session,
                    t(if (data.text("mode") == "compose") "Open draft" else "Open in Mail"), target)
            }
        }
        "RuleReceipt" -> NessieCard {
            var expanded by remember { mutableStateOf(false) }
            NessieCardHeader(data.text("headline"), status = t("Always allowed"), tone = NessieTone.Success)
            val rule = data.text("rule")
            NessieText(if (rule.isEmpty()) t("You turned off confirmation for this account.")
                else t("Allowed by what you told me: “%@”", rule))
            CardText(data.text("audience"))
            CardLink(card.session, t("Change this"), "/settings/accounts")
            if (data.text("details").isNotBlank()) {
                NessieButton(t(if (expanded) "Hide the details" else "Show the details"),
                    onClick = { expanded = !expanded })
                if (expanded) NessieText(data.text("details"))
            }
        }
        "SearchResults" -> CardSearchResults(card, data)
        "DashboardWidgets" -> card.metadata.rows("dashboardEmbeds").forEach { embed ->
            val id = segment(embed.text("embedId"))
            if (id.isNotEmpty()) key(id) { CardDashboardWidget(card, id) }
        }
        "TicketWorkEvent" -> CardProse(card.session, card.twin)
    }
}

/** One embedded widget, drawn by the dashboard page's own card and followed as the web follows it. */
@Composable
private fun CardDashboardWidget(card: ConversationCard, id: String) {
    val actions = rememberActions()
    RefreshVisiblePage(card.session, busy = false, interval = 60_000L) { actions.refresh() }
    CardRead(card, "/api/v1/integrations/dashboard-embeds/$id", actions) { wire ->
        val embed = wire.obj("data")
        val raw = embed.obj("projection")
        val projection = if (!embed.optBoolean("visible")) null
            else runCatching { DashboardProjection.of(raw) }.getOrNull()
        if (projection == null) {
            DashboardNote(card.session.dashboards("unavailableWidget"))
            return@CardRead
        }
        val dashboard = segment(raw.text("dashboardId"))
        val project = segment(raw.text("projectId"))
        DashboardWidgetCard(
            card.session, widget = null, projection = projection, failed = false, onRetry = null, embedded = true,
        ) {
            val live = embed.text("mode") == "live" && projection.state in setOf("fresh", "stale")
            if (live && !card.message.optBoolean("requiresConfirmation")) {
                CardChartPeriodQuestion(card, embed.text("embedId").ifBlank { id }, raw)
            }
            if (project.isNotBlank() && dashboard.isNotBlank()) {
                CardLink(card.session, card.session.dashboards("openDashboard"),
                    "/projects/$project/dashboards/$dashboard")
            }
        }
    }
}

internal fun cardChannelLink(value: JSONObject): String {
    val channel = segment(value.text("channelId"))
    val thread = segment(value.text("threadId"))
    return if (channel.isEmpty() || thread.isEmpty()) "" else "/channels/$channel/threads/$thread"
}

internal fun cardQuery(path: String, vararg params: Pair<String, String>): String {
    val uri = Uri.parse(path).buildUpon()
    params.filter { it.second.isNotBlank() }.forEach { (name, value) -> uri.appendQueryParameter(name, value) }
    return uri.build().toString()
}

private fun cardMailPath(data: JSONObject): String? {
    val source = data.text("source")
    if (source !in setOf("gmail", "microsoft", "mailbox")) return null
    val account = segment(data.text("accountId"))
    if (source.isEmpty() || account.isEmpty()) return null
    val accountPath = "/channels/inbox/mail/$source/$account"
    val folder = data.text("folder")
    return when (data.text("mode")) {
        "account" -> cardQuery(accountPath, "folder" to folder)
        "thread" -> data.text("threadId").takeIf(String::isNotBlank)?.let {
            cardQuery("$accountPath/threads/${segment(it)}", "folder" to folder)
        }
        "compose" -> cardQuery("$accountPath/compose", "folder" to folder, "threadId" to data.text("threadId"),
            "draftId" to data.text("draftId"))
        else -> null
    }
}

/** The link from a reply back to the earlier message it is about, saying whose it is and how it starts. */
@Composable
private fun CardMessageReference(card: ConversationCard, messageId: String) {
    val t = card.t
    val earlier = LocalEarlierMessage.current(messageId)
    val spoken = if (earlier == null) t("messageRef.goToEarlierMessage")
        else t("messageRef.goToEarlierMessageFrom", earlier.author)
    NessieCard(Modifier.semantics { contentDescription = spoken }) {
        NessiePressable({ card.session.open(card.threadPath + "/replies/" + segment(messageId)) }) {
            Column {
                NessieText("↩ " + (earlier?.author ?: t("Earlier message")), role = NessieTextRole.Footnote)
                if (earlier != null && earlier.excerpt.isNotEmpty()) NessieText(
                    earlier.excerpt, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted, maxLines = 1)
            }
        }
    }
}
