package works.nessie.chat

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
    CardRead(card, path, actions, twin = true) { wire ->
        val job = wire.obj("data")
        if (job.id != id) return@CardRead
        val busy = actions.busy != null
        val setup = job.obj("setup")
        val goal = job.optJSONObject("goal")
        NessieCard {
            NessieCardHeader(job.text("title").ifBlank { job.text("name") })
            CardText(job.text("summary"))
            CardText(job.text("objective"))
            CardText(setup.text("summary"))
            val proposal = setup.obj("proposal")
            CardText(proposal.text("title"))
            CardText(proposal.text("summary"))
            proposal.obj("scope").cardStrings("allowedActions").forEach { CardText(it) }
            job.rows("accessBlocks").filter { it.text("status") in setOf("waiting", "ready", "resuming") }.forEach { block ->
                CardText(devDetails(block.text("operation"), block.text("resourceRef")))
                CardLink(card.session, t("Open setup"), block.text("setupHref").takeIf { it.startsWith("/") }.orEmpty())
                if (block.text("status") == "waiting" && segment(block.id).isNotEmpty()) {
                    NessieButton(t("Resume"), enabled = !busy,
                        onClick = { post("$path/access/${segment(block.id)}/resume") })
                }
            }
            job.rows("artifacts").forEach { item ->
                val href = item.text("href")
                val label = item.text("title").ifBlank { t("Open") }
                if (Regex("/api/attachments/[A-Za-z0-9_-]{1,100}").matches(href)) {
                    CardDownload(card, actions, label, href, label)
                } else if (!href.startsWith("/api/")) CardLink(card.session, label, href)
            }
            CardLink(card.session, t("Open team and work"), job.text("teamHref"))
            if (job.optBoolean("canSaveTeam")) NessieButton(t("Save this team"), enabled = !busy,
                onClick = { post("$path/save-team") })
            if (job.optBoolean("canFinish")) NessieButton(t("Finish"), enabled = !busy,
                onClick = { post("$path/finish") })
            if (goal == null && job.optBoolean("canStop")) {
                NessieButton(t("Stop"), enabled = !busy, onClick = { stop = { post("$path/stop") } })
            }
            if (goal != null) {
                val goalPath = "/api/v1/tasks/goals/outcome_job/$id"
                val details = readPage(goalPath, actions.version) { card.session.get(goalPath) }
                val current = details.value ?: goal
                CardText(current.text("title"))
                CardText(current.text("description"))
                listOf("pause" to "Pause", "resume" to "Resume", "stop" to "Stop").forEach { (verb, title) ->
                    if (current.optBoolean("can" + verb.replaceFirstChar(Char::uppercaseChar))) {
                        val run = { post(goalPath, cardJson("revision" to current.optInt("revision"), "action" to verb)) }
                        NessieButton(t(title), enabled = !busy && current.has("revision"),
                            onClick = { if (verb == "stop") stop = run else run() })
                    }
                }
            }
        }
    }
    stop?.let { confirm ->
        NessieConfirm(true, t("Stop"), t("Stop"), t("Cancel"), onConfirm = confirm, onDismiss = { stop = null })
    }
}
