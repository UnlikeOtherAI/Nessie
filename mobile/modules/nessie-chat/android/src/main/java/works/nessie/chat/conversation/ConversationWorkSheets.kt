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
internal fun ConversationResearchBrief(session: PageSession, id: String, close: () -> Unit) {
    val t = session.copy
    val actions = rememberActions()
    val path = "$researchRuns/${segment(id)}"
    val requests = remember(id) { ResearchRequests() }
    val edits = remember(id) { BriefEdits() }
    val planChoices = remember(id) { ResearchPlanChoices() }
    var showSettings by remember(id) { mutableStateOf(false) }
    var reply by remember(id) { mutableStateOf("") }
    var sent by remember(id) { mutableStateOf<ResearchSubmission?>(null) }
    var lastReply by remember(id) { mutableStateOf("") }
    var tier by remember(id) { mutableStateOf("full") }
    var publish by remember(id) { mutableStateOf(false) }
    var confirming by remember(id) { mutableStateOf(false) }
    var replacing by remember(id) { mutableStateOf(false) }
    var base by remember(id) { mutableStateOf<JSONObject?>(null) }
    var changed by remember(id) { mutableStateOf<List<String>>(emptyList()) }
    val admin = readPage("research-role", actions.version) {
        session.get("/api/auth/me").obj("user").researchStrings("roleIds").any { it in listOf("admin", "owner") }
    }.value == true
    KeepResearchDraft(session, id, reply, lastReply, edits) { words, last -> reply = words; lastReply = last }
    val read = readPageWithPolicy(path, actions.version, clearOnAccessLoss = true) {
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
    val pending = brief?.optJSONObject("pendingAction")
    val actionError = pending?.optJSONObject("error")
    val inFlight = researchActionInFlight(pending != null, actionError != null)
    val busy = actions.busy != null || inFlight || sent != null || read.loading || read.failed
    // A withdrawn permission cannot be repaired here: the way on is a new research.
    val withdrawn = brief?.obj("delivery")?.let {
        it.text("state") == "blocked" && it.text("blockedReason") == "requester_identity_changed"
    } == true
    val cancelling = pending?.text("kind") == "cancel" && actionError == null
    val edit = drafting && viewer.optBoolean("canEdit") && !busy && !replying && !withdrawn && !cancelling
    val poll = status in setOf("starting", "running") || drafting && (replying || inFlight)
    LaunchedEffect(path, poll, actions.version) {
        if (poll) { delay(3000); actions.refresh() }
    }
    LaunchedEffect(brief?.optInt("revision", -1)) {
        val current = brief ?: return@LaunchedEffect
        val previous = base
        base = current
        if (previous == null || previous.optInt("revision", -1) == current.optInt("revision", -1)) return@LaunchedEffect
        if (!edits.dirty()) return@LaunchedEffect
        val submission = sent
        changed = researchChanged(t, previous, current, submission?.pillars, submission?.settings.orEmpty())
        edits.rebase(current)
    }
    LaunchedEffect(brief, sent, read.loading, read.failed, actions.busy) {
        val submission = sent ?: return@LaunchedEffect
        if (brief == null || brief === submission.previous || read.loading || read.failed ||
            actions.busy != null || inFlight || replying) {
            return@LaunchedEffect
        }
        val refused = pending?.text("actionId") == submission.id && actionError != null
        if (!refused) {
            val plannerFailed = submission.operation == "messages" &&
                brief.obj("plannerTurn").text("status") == "failed"
            if (!plannerFailed && submission.operation == "messages" && reply.trim() == lastReply) reply = ""
            if (!plannerFailed || brief.optInt("revision", -1) != submission.previous.optInt("revision", -1)) {
                edits.reset()
            }
        }
        sent = null
    }
    fun submit(operation: String, payload: JSONObject) {
        val action = when (operation) {
            "messages" -> ResearchAction.Reply
            "start" -> ResearchAction.Start
            "cancel" -> ResearchAction.Cancel
            else -> ResearchAction.Deliver
        }
        actions.submitRecovering(operation, { error ->
            val refusal = researchRefusal(t, error, action, admin)
            if (!refusal.retrySame) requests.accepted()
            refusal.message
        }) {
            changed = emptyList()
            if (operation == "messages") lastReply = payload.text("message")
            try {
                val sentPillars = edits.pillars
                val sentSettings = edits.settings.toMap()
                val body = requests.identify(operation, payload)
                session.post("$path/$operation", body)
                requests.accepted()
                if (brief != null && (operation == "messages" || operation == "start")) {
                    sent = ResearchSubmission(body.text("actionId"), operation, brief, sentPillars, sentSettings)
                }
            } finally {
                // Reconcile a planner turn even if its submission response was lost.
                if (session.active()) actions.refresh()
            }
        }
    }
    NessieSheet(brief?.conversationLabel()?.ifBlank { null } ?: t("Research"), true,
        { if (actions.busy == null) close() }, size = NessieSheetSize.Large) {
        if (read.loading && brief == null) NessieSpinner(label = t("Loading research…"))
        if (read.failed) {
            val message = if (read.accessLost)
                "This research isn’t available to you. It may belong to a conversation you can’t see."
                else "Couldn’t load this research."
            NessieErrorState(t(message), onRetry = actions::refresh)
        }
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        if (brief == null) return@NessieSheet
        val planner = brief.obj("planner").text("displayName").ifBlank { "DeepWater" }
        brief.text("topic").takeIf { it.isNotBlank() }?.let { NessieText(it) }
        ResearchStatus(t, status)
        if (drafting) {
            NessieSegmentedControl(t("Research"), showSettings, { showSettings = it },
                listOf(NessieOption(false, t("Conversation")), NessieOption(true, t("Pillars & settings"))))
        }
        val cancelError = brief.optJSONObject("cancelFailure")
        if (cancelError != null || pending?.text("kind") == "cancel" && actionError != null) {
            val code = cancelError?.text("code") ?: actionError?.text("code").orEmpty()
            NessieErrorState(t(researchCancelErrorKey(code)), layout = NessieStateLayout.Inline)
        } else if (actionError != null) {
            NessieErrorState(t(researchActionErrorKey(actionError.text("code"))), layout = NessieStateLayout.Inline)
        }
        val needsSignIn = drafting && brief.obj("origin").text("kind") == "person" &&
            brief.text("requestedByUserId") == session.route.user && actionError?.text("code") == "identity_required"
        if (withdrawn && drafting && brief.text("requestedByUserId") == session.route.user) {
            NessieNotice(t("Start a new research brief to continue. The permission for this one is no longer valid."),
                tone = NessieTone.Warning) {
                NessieButton(t("New research"), { replacing = true }, variant = NessieButtonVariant.Primary)
            }
        }
        if (changed.isNotEmpty()) {
            val words = t("While you were editing, DeepWater changed %@. Your changes are kept on top — " +
                "check them before you send.", changed.joinToString(", "))
            NessieNotice(words, tone = NessieTone.Info) { NessieButton(t("OK"), { changed = emptyList() }) }
        }
        if (drafting && brief.obj("origin").text("kind") == "agent") {
            NessieText(t("An agent is agreeing this brief with DeepWater. It will ask in " +
                "the conversation if it needs anything from you."))
        }
        if (needsSignIn && !withdrawn) {
            ResearchSignInNotice(session, viewer.optBoolean("canRetryDelivery"), actions.busy != null) {
                submit("deliver", JSONObject())
            }
        }
        if (drafting && !showSettings) {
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
            if (replying) {
                NessieSpinner(label = t("%@ is replying…", planner))
                ResearchElapsed(brief.obj("plannerTurn").text("since"))
            }
            val turn = brief.obj("plannerTurn")
            if (turn.text("status") == "failed") {
                NessieErrorState(t("DeepWater’s research planner couldn’t answer."), layout = NessieStateLayout.Inline)
                if (turn.optBoolean("retryable") && drafting && viewer.optBoolean("canEdit")) {
                    val resend = lastReply.ifBlank {
                        brief.text("topic").takeUnless {
                            brief.rows("messages").any { it.obj("author").text("kind") in setOf("person", "agent") }
                        }.orEmpty()
                    }
                    if (resend.isBlank()) NessieText(t("Write your reply again below to send it."))
                    else NessieButton(t("Send again"), {
                        submit("messages", edits.body(brief, true).put("message", resend))
                    }, enabled = edit && edits.problem(brief) == null)
                }
            }
        }
        if (!drafting) ResearchRunOutcome(t, brief, read.value?.second == true)
        if (drafting && showSettings && edit) ResearchPlanComparison(t, brief, edits, planChoices)
        val savedBrief = remember(id) { BriefEdits() }
        val displayedEdits = if (drafting && viewer.optBoolean("canEdit")) edits else savedBrief
        if (if (drafting) showSettings else brief.researchStrings("pillars").isNotEmpty()) {
            ResearchChapters(t, brief, displayedEdits, edit && !brief.isNull("revision"))
        }
        if ((!drafting || showSettings) && brief.optJSONObject("settings") != null) {
            ResearchSettings(t, brief, displayedEdits, edit && !brief.isNull("revision"))
        }
        if (drafting) {
            val questions = brief.rows("openQuestions")
            if (!showSettings && questions.isNotEmpty()) NessieSection(title = t("Questions from the planner")) {
                questions.forEach { question ->
                    NessieListRow(question.text("question"), subtitle = question.text("why"), titleLines = 6, subtitleLines = 6)
                    if (edit) question.researchStrings("suggestedAnswers").forEach { text ->
                        NessieListRow(text, onClick = {
                            reply = listOf(reply, question.text("question") + "\n" + text).filter { it.isNotBlank() }.joinToString("\n")
                        })
                    }
                }
            }
            val analysis = brief.obj("analysis")
            if (showSettings && analysis.length() > 0) {
                var expanded by remember { mutableStateOf(false) }
                NessieDisclosure(t("The planner’s assessment"), expanded, { expanded = it }) {
                    listOf("approach", "dataFreshness", "estimatedReliability").forEach { field ->
                        analysis.text(field).takeIf { it.isNotBlank() }?.let { NessieText(it) }
                    }
                    (analysis.researchStrings("sourceTypes") + analysis.researchStrings("caveats")).forEach { NessieText(it) }
                    val recommended = analysis.text("recommendedDepth")
                    researchDepths.firstOrNull { it.first == recommended }?.let { (_, label) ->
                        NessieText(t("Suggested depth") + ": " + t(label))
                        val chosen = edits.settings["depth"] as? String ?: brief.obj("settings").text("depth")
                        if (edit && recommended != chosen.ifEmpty { "standard" }) {
                            NessieButton(t("Use %@", t(label)), { edits.settings["depth"] = recommended })
                        }
                    }
                }
            }
            if (!showSettings && viewer.optBoolean("canEdit")) {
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
            if (viewer.optBoolean("canStart") && !withdrawn && !cancelling) {
                val blocked = when {
                    replying -> t("You can start once %@ has replied.", planner)
                    brief.isNull("revision") -> t("You can start once %@ has answered.", planner)
                    edits.cleaned(brief).isEmpty() -> t("Add at least one pillar before you start the research.")
                    else -> edits.problem(brief)?.let { t(it) }
                }
                blocked?.let { NessieText(it) }
                val personal = brief.obj("origin").text("kind") == "person"
                if (!busy) {
                    NessieChoiceRow(t("Full report"), tier == "full", { tier = "full" })
                    NessieChoiceRow(t("Summary only"), tier == "summary", { tier = "summary" })
                    if (tier == "summary") {
                        NessieText(t("Summary only skips final report composition, including Dissertation."),
                            role = NessieTextRole.Caption)
                    }
                    if (personal) {
                        NessieSwitchRow(t("Publish on research.deepwater.live"), publish, { publish = it })
                        NessieText(t("Anyone with the link can read the " +
                            "finished report."), role = NessieTextRole.Caption)
                        if (publish) NessieText(t("Will be published on research.deepwater.live."))
                    }
                }
                NessieButton(t(if (tier == "summary") "Start summary" else "Start full report"), {
                    val payload = edits.body(brief, false).put("outputTier", tier).put("revision", brief.getInt("revision"))
                    if (personal) payload.put("public", publish)
                    submit("start", payload)
                }, enabled = !busy && blocked == null)
            }
        }
        if (brief.obj("origin").text("kind") == "agent") {
            NessieText(t("An agent started this research, so it stays private to " +
                "the people who can see this conversation."),
                role = NessieTextRole.Caption)
        }
        if (cancelling) {
            NessieText(t(if (drafting) "Discarding this brief…" else "Stopping this research…"))
        } else if (viewer.optBoolean("canCancel") && status !in setOf("completed", "cancelled", "failed")) {
            val canCancel = actions.busy == null && !read.loading && !read.failed
            NessieButton(t(if (drafting) "Discard brief" else "Cancel research"), { confirming = true },
                enabled = canCancel, destructive = true)
            NessieConfirm(confirming, t(if (drafting) "Discard this brief?" else "Stop this research? It can’t be resumed."),
                t(if (drafting) "Discard" else "Stop research"), t("Keep it"),
                { confirming = false; if (canCancel) submit("cancel", JSONObject()) }, { confirming = false })
        }
        ResearchResults(session, brief, actions, actions::refresh)
    }
    if (replacing) {
        ConversationResearch(session, researchRoute(brief?.obj("origin") ?: JSONObject()), "", { replacing = false },
            actions, fresh = true, freshFor = id)
    }
}
