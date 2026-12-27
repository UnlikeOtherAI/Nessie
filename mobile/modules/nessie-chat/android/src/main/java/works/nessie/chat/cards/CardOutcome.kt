package works.nessie.chat

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun CardOutcome(card: ConversationCard) {
    val id = segment(card.metadata.text("outcomeJobId"))
    val path = "/api/v1/agents/outcome-jobs/$id"
    val actions = rememberActions()
    val t = card.t
    var stop by remember { mutableStateOf<(() -> Unit)?>(null) }
    fun post(target: String, body: JSONObject = JSONObject()) {
        actions.submit(target, t("Could not complete this action. Check the details and try again.")) {
            card.session.post(target, body)
            actions.refresh()
            card.refresh()
        }
    }
    val read = readPage(card.session.route.owner to path, actions.version) { card.session.get(path) }
    if (read.failed) return CardOutcomeUnavailable(card, id, actions)
    val job = read.value
    if (job == null) return NessieSpinner(label = t("Loading…"))
    if (job.id != id) return
    actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    Column {
        val busy = actions.busy != null || read.loading
        val setup = job.obj("setup")
        val goal = job.optJSONObject("goal")
        val originId = segment(job.text("originThreadId"))
        val origin = if (originId.isEmpty()) null else readPage(originId, actions.version) {
            card.session.get("/api/v1/agents/threads/$originId/conversation")
        }.value
        val originPath = if (origin != null && origin.id == originId) {
            cardChannelLink(cardJson("channelId" to origin.obj("channel").id, "threadId" to origin.id))
        } else ""
        NessieCard {
            val status = when (job.text("status")) {
                "planning" -> "Planning"
                "awaiting_setup" -> "Needs your review"
                "working" -> if (goal == null) "Working" else ""
                "needs_access" -> "Needs access"
                "completed" -> "Completed"
                "stopped" -> "Stopped"
                else -> ""
            }
            NessieCardHeader(job.text("title"), status = status.takeIf(String::isNotEmpty)?.let { t(it) })
            CardText(goal?.text("objective").orEmpty().ifBlank { job.text("outcome") })
            val proposal = setup.obj("proposal")
            if (setup.length() > 0) {
                val approved = setup.text("status") == "approved"
                val scope = proposal.obj("scope")
                val allowed = scope.cardStrings("allowedActions")
                CardText(t("Team setup: %@", t(if (approved) "approved" else "proposed")))
                CardText(t("Specialists: %lld", proposal.rows("members").size))
                CardText(allowed.joinToString(", ").ifBlank { t("No external actions") })
                CardText(t("Audience: %@",
                    t(if (scope.obj("audience").text("kind") == "private") "private" else "project")))
                val deliverables = proposal.cardStrings("deliverables")
                if (deliverables.isNotEmpty()) {
                    NessieText(t("Deliverables"))
                    deliverables.forEach { CardText(it) }
                }
                val profiles = job.rows("profileDetails")
                if (profiles.isNotEmpty()) NessieText(t("Selected model profiles"))
                profiles.forEach { profile ->
                    NessieListRow(profile.text("label"), subtitle = t("%@ / %@ · revision %@",
                        profile.text("provider"), profile.text("model"), profile.text("revisionId").take(8)))
                    CardText(profile.text("guidance"))
                }
                if (!approved) NessieNotice(t("Review the setup proposal in this conversation before the team starts."))
                CardLink(card.session, t(if (approved) "Open original conversation"
                    else "Change setup in the original conversation"), originPath)
            }
            val graph = readPage(card.session.route.owner to "$path/graph", actions.version) {
                card.session.get("$path/graph")
            }.value
            if (graph != null) CardTeamDiagram(card, graph, links = false)
            // The blocks still waiting for the person, each in the state the server gives it, as the web lists them.
            val waiting = job.rows("accessBlocks").filter { it.text("status") in setOf("waiting", "ready", "resuming") }
            if (waiting.isNotEmpty()) {
                NessieText(t("Needs access"))
                waiting.forEach { block ->
                    CardText(devDetails(block.text("operation"), block.text("resourceRef"), block.text("status")))
                    val setup = block.text("setupHref").takeIf { it.startsWith("/") }.orEmpty()
                    CardLink(card.session, t("Open setup"), setup)
                    val resume = "$path/access/${segment(block.id)}/resume"
                    if (block.text("status") == "waiting" && segment(block.id).isNotEmpty()) {
                        NessieButton(t(if (actions.busy == resume) "Resuming…" else "Resume"), enabled = !busy,
                            onClick = { post(resume) })
                    }
                }
            }
            val artifacts = job.rows("artifacts")
            if (artifacts.isNotEmpty()) NessieText(t("Delivered work"))
            artifacts.forEach { item ->
                val href = item.text("href")
                val label = item.text("summary").ifBlank { item.text("kind") }
                if (Regex("/api/attachments/[A-Za-z0-9_-]{1,100}").matches(href)) {
                    CardDownload(card, actions, label, href, label)
                } else if (href.startsWith("https://") || cardAppPath(href) != null && !href.startsWith("/api/")) {
                    CardLink(card.session, label, href)
                } else CardText(label)
                CardText(t(if (item.text("verifiedAt").isBlank()) "Awaiting verification" else "Verified"))
            }
            CardLink(card.session, t("Open team and work"), job.text("teamHref"))
            if (job.optBoolean("canSaveTeam")) NessieButton(t("Save this team"), enabled = !busy,
                onClick = { post("$path/save-team") })
            if (job.optBoolean("canFinish")) NessieButton(t("Finish"), enabled = !busy,
                onClick = { post("$path/finish") })
            if (goal == null && job.optBoolean("canStop")) {
                NessieButton(t("Stop"), enabled = !busy, onClick = { stop = { post("$path/stop") } })
            }
            if (goal != null) CardGoalControls(card, goal, actions, read.loading) { actions.refresh(); card.refresh() }
        }
    }
    stop?.let { confirm ->
        NessieConfirm(true, t("Stop"), t("Stop"), t("Cancel"), onConfirm = confirm, onDismiss = { stop = null })
    }
}
