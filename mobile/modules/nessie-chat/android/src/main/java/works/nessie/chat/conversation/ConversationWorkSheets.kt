package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import org.json.JSONObject
import java.util.UUID
import works.nessie.ui.*

@Composable
internal fun ConversationTicket(session: PageSession, route: ConversationRoute, message: JSONObject, close: () -> Unit) {
    val t = session.copy
    val actions = rememberActions()
    var title by remember(message.id) { mutableStateOf(message.text("content").lineSequence().firstOrNull().orEmpty().take(120)) }
    var detail by remember(message.id) { mutableStateOf(message.text("content")) }
    var purpose by remember(message.id) { mutableStateOf("") }
    var project by remember { mutableStateOf("") }
    var board by remember { mutableStateOf("") }
    var priority by remember { mutableStateOf("medium") }
    val projects = readPage(route.channel, actions.version) { session.page("/api/v1/tasks/projects").rows("data") }
    val boards = readPage(project, actions.version) {
        if (project.isEmpty()) emptyList()
        else session.page("/api/v1/tasks/projects/${segment(project)}/boards").rows("data")
    }
    NessieSheet(t("Create ticket"), true, close,
        confirm = NessieSheetAction(t("Create ticket"), enabled = title.isNotBlank() && project.isNotEmpty() &&
            board.isNotEmpty(), isLoading = actions.busy != null) {
            actions.submit("ticket", t("Try again")) {
                val body = JSONObject().put("title", title.trim()).put("detail", detail.trim())
                    .put("priority", priority).put("projectId", project).put("boardId", board)
                if (purpose.isNotBlank()) body.put("purpose", purpose.trim())
                val created = session.post("/api/v1/tasks", body)
                if (created.id.isEmpty()) throw PageFailure("TICKET_UNAVAILABLE")
                close()
                session.open(conversationQuery("/projects/${segment(project)}/board", "task" to created.id))
            }
        }) {
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        NessieFormField(t("Title")) { NessieTextField(title, { title = it }, t("Title")) }
        NessieFormField(t("Purpose")) { NessieTextField(purpose, { purpose = it }, t("Purpose")) }
        NessieFormField(t("Description")) { NessieTextArea(detail, { detail = it }, t("Description")) }
        NessieSection(title = t("Project")) {
            ConversationReadStatus(session, projects, actions)
            projects.value.orEmpty().forEach {
                NessieListRow(it.conversationLabel(), isSelected = project == it.id, onClick = {
                    if (project != it.id) { project = it.id; board = "" }
                })
            }
        }
        NessieSection(title = t("Board")) {
            ConversationReadStatus(session, boards, actions)
            boards.value.orEmpty().forEach {
                NessieListRow(it.conversationLabel(), isSelected = board == it.id, onClick = { board = it.id })
            }
        }
        NessieSection(title = t("Priority")) {
            listOf("low" to "Low", "medium" to "Medium", "high" to "High", "urgent" to "Urgent").forEach { (id, label) ->
                NessieListRow(t(label), isSelected = priority == id, onClick = { priority = id })
            }
        }
    }
}

private const val researchRuns = "/api/v1/integrations/products/deep-water/research-runs"

@Composable
internal fun ConversationResearch(
    session: PageSession, route: ConversationRoute, initialTopic: String, close: () -> Unit, actions: PageActions,
) {
    val t = session.copy
    val capability = readPage(route.channel, actions.version) {
        session.page("/api/v1/integrations/products").rows("data")
            .firstOrNull { it.text("slug") == "deep-water" }?.obj("research")?.text("state").orEmpty()
    }
    var topic by remember(route) { mutableStateOf(initialTopic) }
    var background by remember(route) { mutableStateOf("") }
    var run by remember(route) { mutableStateOf(session.uri.getQueryParameter("research")?.takeUnless { it == "new" }.orEmpty()) }
    val action = remember(route) { UUID.randomUUID().toString() }
    if (run.isNotEmpty() && segment(run).isNotEmpty()) {
        ConversationResearchBrief(session, run, close)
        return
    }
    val available = capability.value == "ready" && route.thread.isNotEmpty()
    NessieSheet(t("Research"), true, close,
        confirm = NessieSheetAction(t("conversation.planResearch"), enabled = available && topic.isNotBlank(),
            isLoading = actions.busy != null) {
            actions.submit("research", t("Check your connection, then try again.")) {
                val origin = JSONObject().put("kind", "thread").put("channelId", route.channel).put("threadId", route.thread)
                if (route.root.isNotEmpty()) origin.put("rootMessageId", route.root)
                val body = JSONObject().put("actionId", action).put("origin", origin).put("topic", topic.trim())
                if (background.isNotBlank()) body.put("context", background.trim())
                val response = session.post(researchRuns, body)
                if (response.id.isEmpty()) throw PageFailure("RESEARCH_UNAVAILABLE")
                run = response.id
            }
        }) {
        ConversationReadStatus(session, capability, actions)
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        if (available) {
            NessieFormField(t("Topic")) { NessieTextField(topic, { topic = it }, t("Topic")) }
            NessieFormField(t("Background")) { NessieTextField(background, { background = it }, t("Background")) }
        } else if (!capability.loading && capability.value != null) {
            NessieEmptyState(t(if (route.thread.isEmpty()) "Conversation unavailable" else "conversation.researchUnavailable"))
        }
    }
}

@Composable
private fun ConversationResearchBrief(session: PageSession, id: String, close: () -> Unit) {
    val t = session.copy
    val actions = rememberActions()
    val path = "$researchRuns/${segment(id)}"
    var tick by remember(id) { mutableIntStateOf(0) }
    var reply by remember(id) { mutableStateOf("") }
    var replyAction by remember(id) { mutableStateOf(UUID.randomUUID().toString()) }
    var startAction by remember(id) { mutableStateOf(UUID.randomUUID().toString()) }
    var cancelAction by remember(id) { mutableStateOf(UUID.randomUUID().toString()) }
    var deliveryAction by remember(id) { mutableStateOf(UUID.randomUUID().toString()) }
    var tier by remember(id) { mutableStateOf("full") }
    val read = readPage(path, tick) { session.get("$path/brief") }
    val brief = read.value
    val viewer = brief?.obj("viewer") ?: JSONObject()
    val status = brief?.text("status").orEmpty()
    LaunchedEffect(path, status) {
        while (status in setOf("", "drafting", "starting", "running")) { delay(5000); tick++ }
    }
    NessieSheet(brief?.conversationLabel()?.ifEmpty { null } ?: t("Research"), true, close) {
        if (read.loading && brief == null) NessieSpinner(label = t("Loading…"))
        if (read.failed) NessieErrorState(t("Try again"), onRetry = { tick++ })
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        if (brief != null) {
            val topic = brief.text("topic")
            if (topic.isNotEmpty()) NessieText(topic)
            brief.rows("messages").forEach { message ->
                val text = message.text("content").ifEmpty { message.text("message") }
                if (text.isNotEmpty()) NessieText(text, selectable = true)
            }
            val stages = brief.rows("stages")
            stages.forEach { NessieListRow(it.conversationLabel().ifEmpty { it.text("id") }, subtitle = it.text("status")) }
            if (status == "drafting" && viewer.optBoolean("canEdit")) {
                NessieComposer(reply, { reply = it }, t("Message"), {
                    actions.submit("research-reply", t("Try again")) {
                        session.post("$path/messages", JSONObject().put("actionId", replyAction).put("message", reply.trim()))
                        reply = ""
                        replyAction = UUID.randomUUID().toString()
                        tick++
                    }
                }, isBusy = actions.busy != null)
            }
            if (viewer.optBoolean("canStart") && brief.has("revision")) {
                NessieListRow(t("Full report"), isSelected = tier == "full", onClick = { tier = "full" })
                NessieListRow(t("Summary"), isSelected = tier == "summary", onClick = { tier = "summary" })
                NessieButton(t(if (tier == "summary") "Start summary" else "Start full report"), {
                    actions.submit("research-start", t("Try again")) {
                        session.post("$path/start", JSONObject().put("actionId", startAction)
                            .put("outputTier", tier).put("revision", brief.optInt("revision")))
                        startAction = UUID.randomUUID().toString()
                        tick++
                    }
                }, enabled = actions.busy == null)
            }
            if (viewer.optBoolean("canCancel")) NessieButton(t("Cancel research"), {
                actions.submit("research-cancel", t("Try again")) {
                    session.post("$path/cancel", JSONObject().put("actionId", cancelAction))
                    cancelAction = UUID.randomUUID().toString()
                    tick++
                }
            }, enabled = actions.busy == null, destructive = true)
            if (viewer.optBoolean("canDeliver")) NessieButton(t("conversation.deliverReport"), {
                actions.submit("research-deliver", t("Try again")) {
                    session.post("$path/deliver", JSONObject().put("actionId", deliveryAction))
                    deliveryAction = UUID.randomUUID().toString()
                    tick++
                }
            }, enabled = actions.busy == null)
        }
    }
}

