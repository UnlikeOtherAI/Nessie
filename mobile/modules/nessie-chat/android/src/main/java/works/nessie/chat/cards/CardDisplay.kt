package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun CardText(
    text: String, role: NessieTextRole = NessieTextRole.Body, color: NessieColorRole = NessieColorRole.Ink,
) {
    if (text.isNotBlank()) NessieText(text, role = role, color = color)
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
        "MessageReference" -> CardLink(card.session, t("Earlier message"),
            card.threadPath + "/replies/" + segment(data.text("messageId")))
        "Handoff" -> CardLink(card.session, data.text("targetName") + " · " + t("Continue there"),
            cardChannelLink(data))
        "VoiceCall" -> NessieCard {
            val seconds = data.optLong("durationMs") / 1000
            val duration = "%d:%02d".format(java.util.Locale.ROOT, seconds / 60, seconds % 60)
            NessieCardHeader(t("Voice call"), status = duration)
            if (data.optInt("turnCount") > 0) NessieText(t("Turns: %lld", data.optInt("turnCount")))
            CardText(card.twin)
        }
        "Mail" -> {
            val target = cardMailPath(data)
            if (target != null) CardLink(card.session,
                t(if (data.text("mode") == "compose") "Open draft" else "Open in Mail"), target)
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
        "SearchResults" -> NessieCard {
            NessieCardHeader(data.text("query"), eyebrow = t("Web search"),
                status = data.optInt("page").takeIf { it > 1 }?.let { t("Page %lld", it) })
            listOf("answer", "knowledgePanel").forEach { field ->
                val panel = data.obj(field)
                CardText(panel.text("title"))
                CardText(panel.text("description").ifBlank { panel.text("text") })
            }
            data.rows("results").forEach { result ->
                val url = cardExternalUrl(result.text("url"))
                if (url != null) CardLink(card.session, result.text("title").ifBlank { url }, url)
                else CardText(result.text("title"))
                CardText(result.text("snippet"))
            }
            val related = data.cardStrings("related")
            if (related.isNotEmpty()) {
                NessieText(t("Related searches"))
                related.forEach { CardText(it) }
            }
            CardText(data.text("provider"))
        }
        "DashboardWidgets" -> card.metadata.rows("dashboardEmbeds").forEach { embed ->
            val id = segment(embed.text("embedId"))
            if (id.isNotEmpty()) key(id) { CardDashboardWidget(card, id) }
        }
        "TicketWorkEvent" -> CardText(card.twin)
    }
}

@Composable
private fun CardDashboardWidget(card: ConversationCard, id: String) {
    val actions = rememberActions()
    CardRead(card, "/api/v1/integrations/dashboard-embeds/$id", actions) { wire ->
        val embed = wire.obj("data")
        if (!embed.optBoolean("visible")) return@CardRead
        val projection = embed.obj("projection")
        val dashboard = segment(projection.text("dashboardId"))
        val project = segment(projection.text("projectId"))
        val definition = projection.obj("definition")
        val title = definition.obj("presentation").text("title").ifBlank { card.t("Dashboard widget") }
        NessieCard {
            NessieCardHeader(title)
            if (projection.text("state") in setOf("fresh", "stale")) {
                val rows = projection.obj("dataset").rows("rows").take(10)
                CardDashboardTrend(title, definition, rows)
                rows.forEach { row ->
                    row.keys().forEach { field ->
                        val value = row.cardScalar(field)
                        if (value.isNotBlank()) NessieListRow(field, subtitle = value)
                    }
                }
            }
            if (project.isNotBlank() && dashboard.isNotBlank()) {
                CardLink(card.session, card.t("Dashboard"), "/projects/$project/dashboards/$dashboard")
            }
        }
    }
}

@Composable
private fun CardDashboardTrend(title: String, definition: JSONObject, rows: List<JSONObject>) {
    val binding = definition.obj("binding")
    val category = when (definition.text("kind")) {
        "timeseries" -> binding.text("x")
        "bar" -> binding.text("category")
        else -> return
    }
    if (category.isBlank()) return
    val metrics = binding.rows("series").filter { it.text("key").isNotBlank() }
    val tones = listOf(NessieTone.Accent, NessieTone.Success, NessieTone.Warning, NessieTone.Info, NessieTone.Danger)
    val series = metrics.mapIndexed { index, metric ->
        NessieTrendSeries(metric.text("label").ifBlank { metric.text("key") }, tones[index % tones.size])
    }
    val points = rows.mapNotNull { row ->
        val label = row.cardScalar(category).takeIf(String::isNotBlank) ?: return@mapNotNull null
        NessieTrendPoint(label, metrics.map { metric -> (row.opt(metric.text("key")) as? Number)?.toDouble() })
    }
    NessieTrendChart(title, series, points)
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
        "thread" -> data.text("threadId").takeIf(String::isNotBlank)?.let { cardQuery("$accountPath/threads/${segment(it)}", "folder" to folder) }
        "compose" -> cardQuery("$accountPath/compose", "folder" to folder, "threadId" to data.text("threadId"),
            "draftId" to data.text("draftId"))
        else -> null
    }
}
