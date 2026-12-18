package works.nessie.chat

import androidx.compose.runtime.*
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import android.net.Uri
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.json.JSONObject
import works.nessie.ui.*
import java.util.UUID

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
        "Table" -> "/api/v1/tables/" + segment(pointer.text("tableId"))
        "WorkflowPreview" -> "/api/v1/workflows/" + segment(pointer.text("workflowTemplateId"))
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
                "Progress" -> CardProgress(card, data)
                "Dashboard" -> {
                    NessieCardHeader(data.text("title"), eyebrow = t("Dashboard"))
                    CardLink(card.session, t("Open"), card.threadPath + "/dashboards/" +
                        segment(pointer.text("dashboardId")))
                }
                "Conversation" -> {
                    val target = cardChannelLink(cardJson("channelId" to data.obj("channel").id, "threadId" to data.id))
                    NessieCardHeader(data.text("title").ifBlank { data.obj("channel").text("label") })
                    CardText(data.obj("lastMessage").text("content"))
                    CardLink(card.session, t("Open conversation"), target)
                }
                "Table" -> {
                    val view = data.rows("views").firstOrNull { it.id == pointer.text("viewId") }
                    NessieCardHeader(data.obj("table").text("name"))
                    CardText(view?.text("name").orEmpty())
                    CardLink(card.session, t("Open table"), cardQuery("/knowledge-base/tables/" +
                        segment(pointer.text("tableId")), "view" to view?.id.orEmpty()))
                }
                "WorkflowPreview" -> {
                    NessieCardHeader(data.text("name"), eyebrow = t("Workflow preview"))
                    CardText(data.text("description"))
                    CardLink(card.session, t("Open"), "/admin/automations?tab=workflows")
                }
                "Outbox" -> {
                    val counts = data.obj("counts")
                    NessieCardHeader(data.text("title"), eyebrow = t("Outbox"))
                    val review = counts.optInt("to_review")
                    if (review > 0) NessieText(t("To review: %lld", review))
                    CardLink(card.session, t(if (review > 0) "Review in the Outbox" else "Open in the Outbox"),
                        cardQuery("/comms/outbox", "request" to pointer.text("requestId")))
                }
                "Specialists" -> {
                    val nodes = data.rows("nodes").associateBy { it.text("agentId").ifBlank { it.id } }
                    NessieCardHeader(nodes[data.text("rootAgentId")]?.text("name") ?: t("Agent"),
                        eyebrow = t("Specialists"))
                    data.rows("edges").filter { it.opt("enabled") != false }.forEach { edge ->
                        val agent = nodes[edge.text("specialistAgentId")]
                        if (agent != null) NessieListRow(agent.text("name"), subtitle = edge.text("purpose"))
                    }
                }
            }
        }
    }
}

@Composable
private fun CardProgress(card: ConversationCard, todo: JSONObject) {
    val steps = todo.rows("steps")
    val folded = steps.filter { it.text("status") == "pending" && it.text("note").isBlank() }.drop(2)
    var expanded by remember { mutableStateOf(false) }
    NessieCardHeader(todo.text("title"), status = cardStatus(card.t, todo.text("status")))
    steps.filter { expanded || it !in folded }.forEach { step ->
        NessieListRow(step.text("title").ifBlank { step.text("label") }, subtitle = step.text("note"),
            meta = cardStatus(card.t, step.text("status")))
    }
    if (folded.isNotEmpty()) NessieButton(card.t(if (expanded) "Hide the details" else "Show the details"),
        onClick = { expanded = !expanded })
}

private fun cardStatus(t: PageCopy, raw: String): String? = when (raw) {
    "completed" -> t("Completed")
    "failed" -> t("Failed")
    "running" -> t("Running")
    "cancelled" -> t("Cancelled")
    "pending" -> t("Pending")
    "paused" -> t("Paused")
    "queued" -> t("Queued")
    "active" -> t("Active")
    else -> null
}

@Composable
private fun CardLists(card: ConversationCard, part: String) {
    val t = card.t
    val actions = rememberActions()
    var page by remember { mutableIntStateOf(0) }
    var selected by remember { mutableStateOf("") }
    val tickets = part == "Tickets"
    val pointer = card.data(part)
    val ids = pointer.cardStrings("taskIds").chunked(10)
    val base = if (tickets) "/api/v1/tasks" else "/api/v1/messaging/messages/${segment(card.message.id)}/reference-list"
    val path = if (tickets) cardQuery(base, "ids" to ids.getOrNull(page).orEmpty().joinToString(",")) else base
    CardRead(card, path, actions, twin = true) { wire ->
        val rows = wire.rows("data")
        val pages = if (tickets) ids.size else ((rows.size + 4) / 5).coerceAtLeast(1)
        val current = page.coerceIn(0, (pages - 1).coerceAtLeast(0))
        val shown = if (tickets) {
            val byId = rows.associateBy { it.id }
            ids.getOrNull(current).orEmpty().mapNotNull(byId::get)
        } else rows.drop(current * 5).take(5)
        val title = if (tickets) "Tickets" else when (pointer.text("kind")) {
            "email" -> "Email"
            "documents" -> "Documents"
            else -> "Records"
        }
        NessieCard {
            NessieCardHeader(t(title))
            if (shown.isEmpty()) CardText(card.twin)
            shown.forEach { row ->
                val label = row.text("title").ifBlank { row.text("purpose").ifBlank { t("Untitled") } }
                if (tickets) {
                    val project = segment(row.text("projectId"))
                    if (project.isNotBlank()) CardLink(card.session, label,
                        cardQuery("/projects/$project/board", "task" to row.id))
                    else CardText(label)
                    CardText(cardStatus(t, row.text("status")).orEmpty())
                } else {
                    NessieButton(label, onClick = { selected = if (selected == row.id) "" else row.id })
                    if (selected == row.id && selected.isNotEmpty()) CardRecordDetail(card, base, selected)
                }
            }
            if (pages > 1) {
                NessieButtonRow {
                    NessieButton(t("Previous"), enabled = current > 0,
                        onClick = { page = current - 1; selected = "" })
                    NessieButton(t("Next"), enabled = current + 1 < pages,
                        onClick = { page = current + 1; selected = "" })
                }
                NessieText(t("Page %1\$lld of %2\$lld", current + 1, pages))
            }
        }
    }
}

@Composable
private fun CardRecordDetail(card: ConversationCard, base: String, item: String) {
    val actions = rememberActions()
    CardRead(card, cardQuery(base, "item" to item), actions) { wire ->
        val record = wire.obj("data")
        CardText(record.text("text"))
        record.rows("fields").forEach { NessieListRow(it.text("label"), subtitle = it.cardScalar("value")) }
        val target = when (record.text("kind")) {
            "documents" -> cardQuery("/knowledge-base/spaces/${segment(record.text("spaceId"))}", "pageId" to record.id)
            "email" -> cardQuery("/admin/agents/${segment(record.text("agentId"))}/mailbox",
                "conversation" to record.text("conversationId"), "message" to record.id)
            else -> ""
        }
        CardLink(card.session, card.t("Open"), target)
    }
}

@Composable
private fun CardStartedWork(card: ConversationCard, pointer: JSONObject) {
    val id = pointer.text("taskId")
    val actions = rememberActions()
    val read = readPage(card.session.route.owner to id, actions.version) {
        val task = card.session.page(cardQuery("/api/v1/tasks", "ids" to id)).rows("data").firstOrNull { it.id == id }
            ?: throw PageFailure("TASK_NOT_FOUND")
        val work = card.session.get("/api/v1/tasks/${segment(id)}/work").rows("records")
            .firstOrNull { it.id == pointer.text("workId") }
        task to work
    }
    NessieCard {
        if (read.failed) {
            CardText(card.twin)
            NessieErrorState(card.t("This card is unavailable."), onRetry = actions::refresh)
        }
        if (read.loading && read.value == null) NessieSpinner(label = card.t("Loading…"))
        val result = read.value
        if (result != null) {
            val (task, work) = result
            NessieCardHeader(task.text("title"), eyebrow = card.t("Started work"),
                status = work?.let { cardStatus(card.t, it.text("status")) })
            val project = segment(task.text("projectId"))
            if (project.isNotEmpty()) CardLink(card.session, card.t("Open"),
                cardQuery("/projects/$project/board", "task" to id))
            val thread = work?.obj("thread")
            val link = if (thread == null) "" else cardChannelLink(
                cardJson("channelId" to thread.text("channelId"), "threadId" to thread.id),
            )
            if (link.isNotEmpty()) CardLink(card.session, card.t("Open the work thread"), link)
        }
    }
}

@Composable
private fun CardResearch(card: ConversationCard, pointer: JSONObject, notice: Boolean) {
    val id = pointer.text("runId")
    val path = "/api/v1/integrations/products/deep-water/research-runs/${segment(id)}"
    val actions = rememberActions()
    val t = card.t
    val read = readPage(card.session.route.owner to path, actions.version) { card.session.get(path) }
    val run = read.value?.takeIf { it.id == id }
    LaunchedEffect(run?.text("status"), actions.version, read.loading) {
        if (!read.loading && run?.text("status") in setOf("starting", "running", "drafting")) {
            delay(4_000)
            actions.refresh()
        }
    }
    if (read.failed) {
        CardText(card.twin)
        NessieErrorState(t("Could not load this card."), onRetry = actions::refresh)
    }
    if (read.loading && run == null) NessieSpinner(label = t("Loading…"))
    if (run == null) return
    val viewer = run.obj("viewer")
    NessieCard {
        if (!notice) {
            NessieCardHeader(run.text("title").ifBlank { run.text("topic") }, eyebrow = t("Research"),
                status = cardStatus(t, run.text("status")))
            CardText(run.obj("progress").text("message"))
        }
        ResearchResults(card.session, run, actions, actions::refresh)
        if (!notice) {
            val channel = segment(run.obj("origin").text("channelId"))
            val destination = if (channel.isEmpty()) "/knowledge-base/views/deep-water-research" else "/channels/$channel"
            val brief = if (run.text("status") == "drafting" && viewer.optBoolean("canEdit")) "Continue the brief" else "View brief"
            CardLink(card.session, t(brief), cardQuery(destination, "research" to id))
        }
        actions.error?.let { NessieErrorState(it) }
    }
}

@Composable
internal fun ResearchResults(session: PageSession, run: JSONObject, actions: PageActions, refresh: () -> Unit) {
    val id = run.id
    val path = "/api/v1/integrations/products/deep-water/research-runs/${segment(id)}"
    val busy = actions.busy != null
    val viewer = run.obj("viewer")
    val artifacts = run.obj("artifacts")
    val clipboard = LocalClipboardManager.current
    val t = session.copy
    var deliveryId by remember(id) { mutableStateOf(UUID.randomUUID().toString()) }
    val summary = run.obj("summary")
    listOf("summary", "report").forEach { field ->
        val page = run.obj(field)
        val space = page.text("spaceId")
        val pageId = page.text("pageId")
        if (space.isNotBlank() && pageId.isNotBlank() &&
            (field == "summary" || pageId != summary.text("pageId") || space != summary.text("spaceId"))) {
            val title = if (field == "summary") t("Open summary") else t("Open the %@ in Documents",
                t(if (run.text("reportKind") == "summary") "summary" else "report"))
            CardLink(session, title, cardQuery("/knowledge-base", "spaceId" to space, "pageId" to pageId))
        }
    }
    if (viewer.optBoolean("canRetryDelivery")) {
        NessieButton(t("Retry import"), enabled = !busy, onClick = {
            actions.submit("deliver", t("Could not complete this action. Check the details and try again.")) {
                session.post("$path/deliver", cardJson("actionId" to deliveryId))
                deliveryId = UUID.randomUUID().toString()
                refresh()
            }
        })
    }
    if (artifacts.optBoolean("report")) {
        NessieButton(t("Copy markdown"), enabled = !busy, onClick = {
            actions.submit("copy", t("The report couldn’t be read for copying. Try again.")) {
                val markdown = session.get("$path/artifacts/report").text("markdown")
                if (markdown.isBlank()) throw PageFailure("EMPTY_RESEARCH_REPORT")
                clipboard.setText(AnnotatedString(markdown))
            }
        })
        val reportLabel = t(if (run.text("reportKind") == "summary") "Download summary (.md)" else "Download report (.md)")
        SavePageFile(session, actions, reportLabel, "$path/artifacts/report.md", "report.md")
    }
    if (artifacts.optBoolean("sources")) {
        SavePageFile(session, actions, t("Download sources (.csv)"), "$path/artifacts/sources.csv", "sources.csv")
    }
    CardLink(session, t("Open on research.deepwater.live"),
        run.text("publicUrl").takeIf { it.startsWith("https://") }.orEmpty())
}

@Composable
internal fun CardDownload(card: ConversationCard, actions: PageActions, label: String, path: String, name: String) =
    SavePageFile(card.session, actions, label, path, name)

@Composable
internal fun SavePageFile(session: PageSession, actions: PageActions, label: String, path: String, name: String) {
    val context = LocalContext.current
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { to ->
        if (to != null && session.active()) {
            actions.submit(path, session.copy("That file couldn’t be downloaded. Try again.")) {
                val temporary = Uri.parse(session.download(path, name))
                withContext(Dispatchers.IO) {
                    val output = context.contentResolver.openOutputStream(to) ?: throw PageFailure("FILE_NOT_WRITABLE")
                    output.use { sink ->
                        val input = context.contentResolver.openInputStream(temporary) ?: throw PageFailure("FILE_NOT_READABLE")
                        input.use { it.copyTo(sink) }
                    }
                }
            }
        }
    }
    NessieButton(label, enabled = actions.busy == null, onClick = {
        if (session.active()) picker.launch(name.substringAfterLast('/').substringAfterLast('\\').ifBlank { "attachment" })
    })
}
