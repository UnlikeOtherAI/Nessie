package works.nessie.chat

import androidx.compose.runtime.*
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.ui.platform.LocalContext
import android.net.Uri
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun CardResourcePart(card: ConversationCard, part: String) {
    val pointer = card.data(part)
    val t = card.t
    val actions = rememberActions()
    val path = when (part) {
        "Tickets", "RecordList" -> {
            CardLists(card, part)
            return
        }
        "Research", "ResearchNotice" -> {
            CardResearch(card, pointer, notice = part == "ResearchNotice")
            return
        }
        "Outcome" -> {
            CardOutcome(card)
            return
        }
        "Progress" -> "/api/v1/agents/todos/" + segment(pointer.text("todoId"))
        "Dashboard" -> "/api/v1/integrations/dashboards/" + segment(pointer.text("dashboardId"))
        "Conversation" -> "/api/v1/agents/threads/${segment(pointer.text("threadId"))}/conversation"
        "Table" -> {
            TableChatCard(card, pointer)
            return
        }
        "WorkflowPreview" -> {
            if (!cardWorkflowReadable(card)) return
            "/api/v1/workflows/" + segment(pointer.text("workflowTemplateId"))
        }
        "Outbox" -> "/api/v1/comms/outbox/requests/" + segment(pointer.text("requestId"))
        "Specialists" -> cardQuery("/api/v1/agents/${segment(pointer.text("rootAgentId"))}/specialists",
            "revision" to pointer.text("revision"))
        "TicketWorkStarted" -> {
            CardStartedWork(card, pointer)
            return
        }
        else -> return
    }
    CardRead(card, path, actions, twin = true) { wire ->
        val data = wire.obj("data")
        NessieCard {
            when (part) {
                "Progress" -> CardTodo(card, data, actions)
                "Dashboard" -> {
                    NessieCardHeader(data.text("title"), eyebrow = t("Dashboard"))
                    // The conversation's own address, as on the web and iOS.
                    CardLink(card.session, t("Open"), card.threadPath + "/dashboards/" +
                        segment(pointer.text("dashboardId")))
                }
                "Conversation" -> CardConversation(card, data, actions)
                "WorkflowPreview" -> {
                    NessieCardHeader(data.text("name"), eyebrow = t("Workflow preview"))
                    CardText(data.text("description"))
                    CardWorkflowDiagram(card, data)
                    CardLink(card.session, t("Open"),
                        "/admin/automations/workflows/designer/" + segment(data.text("id")))
                }
                "Outbox" -> {
                    val counts = data.obj("counts")
                    val views = listOf("to_review" to "toReview", "scheduled" to "scheduled",
                        "with_agent" to "withAgent", "sent" to "sent", "skipped" to "skipped")
                    val prepared = views.sumOf { counts.optInt(it.first) }
                    NessieCardHeader(card.session.outboxCardCount("title", prepared, "title" to data.text("title")),
                        eyebrow = t("Outbox"))
                    val review = counts.optInt("to_review")
                    val lines = views.filter { counts.optInt(it.first) > 0 }
                        .map { card.session.outboxCardCount(it.second, counts.optInt(it.first)) }
                    CardText(lines.joinToString(" · ").ifEmpty { card.session.copy.text("NativeChat", "outbox.card.nothingYet") })
                    CardLink(card.session, t(if (review > 0) "Review in the Outbox" else "Open in the Outbox"),
                        cardQuery("/comms/outbox", "request" to pointer.text("requestId")))
                }
                "Specialists" -> {
                    val root = data.text("rootAgentId")
                    val name = data.rows("nodes").firstOrNull { it.text("agentId") == root }?.text("name")
                    NessieCardHeader(name ?: t("Agent"), eyebrow = t("Specialists"))
                    CardText(t("Saved · revision %@", data.text("revision").take(8)), NessieTextRole.Footnote,
                        NessieColorRole.InkMuted)
                    CardLink(card.session, t("Open Sub-agents"),
                        "/admin/agents/${segment(pointer.text("rootAgentId"))}?tab=sub-agents")
                    CardTeamDiagram(card, data)
                }
            }
        }
        if (part == "Dashboard") {
            val id = segment(pointer.text("dashboardId"))
            DashboardPreview(
                card.session, id, live = true, failure = card.session.dashboards("unavailableDashboard"),
            ) { card.session.open(card.threadPath + "/dashboards/" + id) }
        }
    }
}

/** `outbox.card.<key>_one|_few|_other`, the web's forms for a count. */
private fun PageSession.outboxCardCount(key: String, count: Int, vararg values: Pair<String, Any?>): String {
    val form = if (count == 1) "_one" else if (copy.locale.language == "cs" && count in 2..4) "_few" else "_other"
    return copy.text("NativeChat", "outbox.card.$key$form", "count" to count, *values)
}

@Composable
internal fun CardDownload(card: ConversationCard, actions: PageActions, label: String, path: String, name: String) =
    SavePageFile(card.session, actions, label, path, name)

@Composable
internal fun SavePageFile(session: PageSession, actions: PageActions, label: String, path: String, name: String) {
    val context = LocalContext.current
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) {
        to ->
        if (to != null && session.active()) {
            actions.submit(path, session.copy("That file couldn’t be downloaded. Try again.")) {
                val temporary = Uri.parse(session.download(path, name))
                withContext(Dispatchers.IO) {
                    val output = context.contentResolver.openOutputStream(to) ?: throw PageFailure("FILE_NOT_WRITABLE")
                    output.use { sink ->
                        val input = context.contentResolver.openInputStream(temporary) ?:
                            throw PageFailure("FILE_NOT_READABLE")
                        input.use { it.copyTo(sink) }
                    }
                }
            }
        }
    }
    NessieButton(label, enabled = actions.busy == null, onClick = {
        if (session.active()) picker.launch(
            name.substringAfterLast('/').substringAfterLast('\\').ifBlank { "attachment" })
    })
}

/** Only a team owner or admin may read a workflow; everyone else is told that instead of a failed read. */
@Composable
private fun cardWorkflowReadable(card: ConversationCard): Boolean {
    val admin = cardViewerAdmin(card)
    if (admin == false) NessieCard {
        NessieCardHeader(card.t("Workflow preview"))
        NessieText(card.t("Workflow admin access is required to view this diagram."))
    }
    return admin == true
}
