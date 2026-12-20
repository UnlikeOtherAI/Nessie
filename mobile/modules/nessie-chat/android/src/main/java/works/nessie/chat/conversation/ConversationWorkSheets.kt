package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import org.json.JSONObject
import java.util.UUID
import works.nessie.ui.*

private const val researchRuns = "/api/v1/integrations/products/deep-water/research-runs"

/** A retry of the same action must reconcile the outstanding request, even if the reply was lost. */
internal class ResearchRequests {
    private val ids = mutableMapOf<String, String>()
    fun identify(operation: String, body: JSONObject): JSONObject {
        val key = operation + "/" + body.toString()
        return body.put("actionId", ids.getOrPut(key) { UUID.randomUUID().toString() })
    }
    fun accepted() { ids.clear() }
}

@Composable
internal fun ConversationResearch(
    session: PageSession, route: ConversationRoute?, initialTopic: String, close: () -> Unit, actions: PageActions,
) {
    val t = session.copy
    var run by remember(session.route.owner) {
        mutableStateOf(session.uri.getQueryParameter("research")?.takeUnless { it == "new" }.orEmpty())
    }
    if (run.isNotEmpty() && segment(run).isNotEmpty()) {
        ConversationResearchBrief(session, run, close)
        return
    }
    val capability = readPage(session.route.owner, actions.version) {
        session.page("/api/v1/integrations/products").rows("data")
            .firstOrNull { it.text("slug") == "deep-water" }?.obj("research")?.text("state").orEmpty()
    }
    var topic by remember { mutableStateOf(initialTopic) }
    var background by remember { mutableStateOf("") }
    val requests = remember { ResearchRequests() }
    val busy = actions.busy != null
    val ready = capability.value == "ready" && (route == null || route.thread.isNotEmpty())
    val valid = topic.trim().length in 3..20000 && background.trim().length <= 50000
    NessieSheet(t("Research with DeepWater"), true, { if (!busy) close() },
        confirm = NessieSheetAction(t("Plan with DeepWater"), enabled = ready && valid && !busy, isLoading = busy) {
            actions.submit("research", t("Check your connection, then try again.")) {
                val origin = if (route == null) JSONObject().put("kind", "personal") else
                    JSONObject().put("kind", "thread").put("channelId", route.channel).put("threadId", route.thread)
                if (route != null && route.root.isNotEmpty()) origin.put("rootMessageId", route.root)
                val body = JSONObject().put("origin", origin).put("topic", topic.trim())
                if (background.isNotBlank()) body.put("context", background.trim())
                val response = session.post(researchRuns, requests.identify("open", body))
                run = UUID.fromString(response.id).toString()
                requests.accepted()
            }
        }) {
        ConversationReadStatus(session, capability, actions)
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        if (ready) {
            NessieFormField(t("What do you want to research?"), isRequired = true,
                help = t("Ask the question you want answered. DeepWater’s research planner will reply with questions and a plan."),
                error = if (topic.isNotBlank() && topic.trim().length !in 3..20000)
                    t("Enter a research question between 3 and 20,000 characters.") else null) {
                NessieTextArea(topic, { topic = it }, t("Topic"), enabled = !busy)
            }
            NessieFormField(t("Background"), error = if (background.trim().length > 50000)
                t("Use 50,000 characters or fewer.") else null) {
                NessieTextArea(background, { background = it }, t("Optional: who it’s for, what you already know, or what to leave out."),
                    enabled = !busy)
            }
        } else if (capability.value != null) {
            val state = capability.value
            val role = readPage("research-role", actions.version) {
                session.get("/api/auth/me").obj("user").researchStrings("roleIds").any { it in listOf("admin", "owner") }
            }
            val admin = role.value == true
            val (title, message) = when (state) {
                "team_off" -> "DeepWater is off" to if (admin)
                    "DeepWater is off for this team. Turn it on to start research from any conversation."
                    else "DeepWater is off for this team. Ask a team owner or admin to turn it on."
                "contract_outdated" -> "DeepWater needs updating" to if (admin)
                    "DeepWater needs updating for this team before research can start. Updating takes a moment."
                    else "DeepWater needs updating for this team. Ask a team owner or admin to update it."
                "account_not_linked" -> "Sign in to use DeepWater" to
                    "Your sign-in isn’t linked to your organization’s account for this team. Sign in again with your organization account to start research."
                "ready" -> "Conversation unavailable" to "conversation.researchUnavailable"
                else -> "DeepWater isn’t available" to "DeepWater can’t be reached for this team right now. Try again in a little while."
            }
            NessieEmptyState(t(title), message = t(message))
            if (admin && state in listOf("team_off", "contract_outdated")) {
                NessieButton(t("Open DeepWater settings"), { close(); session.open("/admin/apps/deep-water") })
            }
        }
    }
}

@Composable
private fun ConversationResearchBrief(session: PageSession, id: String, close: () -> Unit) {
    val t = session.copy
    val actions = rememberActions()
    val path = "$researchRuns/${segment(id)}"
    val requests = remember(id) { ResearchRequests() }
    val edits = remember(id) { BriefEdits() }
    var reply by remember(id) { mutableStateOf("") }
    var lastReply by remember(id) { mutableStateOf("") }
    var tier by remember(id) { mutableStateOf("full") }
    var publish by remember(id) { mutableStateOf(false) }
    var confirming by remember(id) { mutableStateOf(false) }
    var problem by remember(id) { mutableStateOf<String?>(null) }
    val read = readPage(path, actions.version) {
        val result = try { session.get("$path/brief") to false }
        catch (failure: PageFailure) {
            if (failure.code != "HTTP_404") throw failure
            session.get(path) to true
        }
        check(result.first.id == id)
        result
    }
    val brief = read.value?.first
    val viewer = brief?.obj("viewer") ?: JSONObject()
    val status = brief?.text("status").orEmpty()
    val drafting = status == "drafting" && read.value?.second == false
    val replying = brief?.obj("plannerTurn")?.text("status") == "replying"
    val pending = brief?.optJSONObject("pendingAction") != null
    val busy = actions.busy != null || pending || read.loading || read.failed
    val edit = drafting && viewer.optBoolean("canEdit") && !busy && !replying
    val poll = status in setOf("starting", "running") || drafting && (replying || pending)
    LaunchedEffect(path, poll, actions.version) {
        if (poll) { delay(3000); actions.refresh() }
    }
    fun submit(operation: String, payload: JSONObject) {
        actions.submit(operation, t("Check your connection, then try again.")) {
            problem = null
            if (operation == "messages") lastReply = payload.text("message")
            try {
                session.post("$path/$operation", requests.identify(operation, payload))
                requests.accepted()
                if (operation == "messages" && reply.trim() == lastReply) reply = ""
                edits.reset()
            } catch (failure: PageFailure) {
                if (failure.detail?.text("code") != "DEEP_WATER_BRIEF_REVISION_CONFLICT") throw failure
                problem = t("The brief changed just before you sent that. Check it, then try again.")
                requests.accepted()
            } finally {
                // Reconcile a planner turn even if its submission response was lost.
                if (session.active()) actions.refresh()
            }
        }
    }
    NessieSheet(brief?.conversationLabel()?.ifBlank { null } ?: t("Research"), true,
        { if (actions.busy == null) close() }, size = NessieSheetSize.Large) {
        if (read.loading && brief == null) NessieSpinner(label = t("Loading research…"))
        if (read.failed) NessieErrorState(t("Try again"), onRetry = actions::refresh)
        (actions.error ?: problem)?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        if (brief == null) return@NessieSheet
        val planner = brief.obj("planner").text("displayName").ifBlank { "DeepWater" }
        brief.text("topic").takeIf { it.isNotBlank() }?.let { NessieText(it) }
        brief.rows("messages").forEach { message ->
            val author = message.obj("author")
            val name = when {
                author.text("userId") == session.route.user -> t("You")
                author.text("kind") == "planner" -> planner
                else -> author.conversationLabel()
            }
            if (name.isNotEmpty()) NessieText(name, role = NessieTextRole.Label)
            if (author.text("kind") == "planner") TranscriptText(session, message.text("content"))
            else NessieText(message.text("content"), selectable = true)
        }
        if (replying) NessieSpinner(label = t("%@ is replying…", planner))
        val turn = brief.obj("plannerTurn")
        if (turn.text("status") == "failed") {
            NessieErrorState(t("DeepWater’s research planner couldn’t answer."), layout = NessieStateLayout.Inline)
            if (turn.optBoolean("retryable") && drafting && viewer.optBoolean("canEdit")) {
                if (lastReply.isBlank()) NessieText(t("Write your reply again below to send it."))
                else NessieButton(t("Send again"), {
                    submit("messages", edits.body(brief, true).put("message", lastReply))
                }, enabled = edit && edits.problem(brief) == null)
            }
        }
        if (drafting) {
            val questions = brief.rows("openQuestions")
            if (questions.isNotEmpty()) NessieSection(title = t("Questions from the planner")) {
                questions.forEach { question ->
                    NessieListRow(question.text("question"), subtitle = question.text("why"), titleLines = 6, subtitleLines = 6)
                    if (edit) question.researchStrings("suggestedAnswers").forEach { text ->
                        NessieListRow(text, onClick = {
                            reply = listOf(reply, question.text("question") + "\n" + text).filter { it.isNotBlank() }.joinToString("\n")
                        })
                    }
                }
            }
            if (viewer.optBoolean("canEdit") && !brief.isNull("revision")) {
                ResearchChapters(t, brief, edits, edit)
                ResearchSettings(t, brief, edits, edit)
            }
            val analysis = brief.obj("analysis")
            if (analysis.length() > 0) {
                var expanded by remember { mutableStateOf(false) }
                NessieDisclosure(t("The planner’s assessment"), expanded, { expanded = it }) {
                    listOf("approach", "dataFreshness", "estimatedReliability").forEach { field ->
                        analysis.text(field).takeIf { it.isNotBlank() }?.let { NessieText(it) }
                    }
                    (analysis.researchStrings("sourceTypes") + analysis.researchStrings("caveats")).forEach { NessieText(it) }
                }
            }
            if (viewer.optBoolean("canEdit")) {
                fun send(content: String) = submit("messages", edits.body(brief, true).put("message", content))
                NessieFormField(t("Reply to %@", planner)) {
                    NessieTextArea(reply, { reply = it }, t("Answer the questions, or say what to change."), enabled = edit)
                }
                if (edits.settings.isNotEmpty() || edits.pillars != null) {
                    NessieText(t("Your pillar and setting edits will be included with this reply."))
                }
                val canSend = edit && edits.problem(brief) == null
                NessieButton(t("Send"), { send(reply.trim()) }, enabled = canSend && reply.trim().length in 1..20000)
                NessieButton(t("Suggest a different approach"), { send(t("Suggest a different approach")) }, enabled = canSend)
            }
            if (viewer.optBoolean("canStart") && !brief.isNull("revision")) {
                val personal = brief.obj("origin").text("kind") == "person"
                if (!busy) {
                    NessieChoiceRow(t("Full report"), tier == "full", { tier = "full" })
                    NessieChoiceRow(t("Summary"), tier == "summary", { tier = "summary" })
                    if (personal) NessieSwitchRow(t("Publish on research.deepwater.live"), publish, { publish = it })
                }
                NessieButton(t(if (tier == "summary") "Start summary" else "Start full report"), {
                    val payload = edits.body(brief, false).put("outputTier", tier).put("revision", brief.getInt("revision"))
                    if (personal) payload.put("public", publish)
                    submit("start", payload)
                }, enabled = !busy && !replying && edits.cleaned(brief).isNotEmpty() && edits.problem(brief) == null)
            }
        }
        brief.obj("progress").text("message").takeIf { it.isNotBlank() }?.let { NessieText(it) }
        if (viewer.optBoolean("canCancel") && status !in setOf("completed", "cancelled", "failed")) {
            NessieButton(t(if (drafting) "Discard brief" else "Cancel research"), { confirming = true },
                enabled = !busy, destructive = true)
            NessieConfirm(confirming, t(if (drafting) "Discard this brief?" else "Stop this research? It can’t be resumed."),
                t(if (drafting) "Discard" else "Stop research"), t("Keep it"),
                { confirming = false; if (!busy) submit("cancel", JSONObject()) }, { confirming = false })
        }
        ResearchResults(session, brief, actions, actions::refresh)
    }
}
