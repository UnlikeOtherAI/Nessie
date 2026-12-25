package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*
import java.util.UUID

/** One research run as the viewer may see it now; a DeepWater notice only adds its actions. */
@Composable
internal fun CardResearch(card: ConversationCard, pointer: JSONObject, notice: Boolean) {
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
        if (!notice) CardProse(card.session, card.twin)
        NessieErrorState(t("Could not load this card."), onRetry = actions::refresh,
            layout = NessieStateLayout.Inline)
    }
    if (read.loading && run == null && !notice) NessieSpinner(label = t("Loading…"))
    if (run == null) return
    NessieCard {
        if (!notice) ResearchSummary(t, run)
        ResearchResults(card.session, run, actions, actions::refresh, notice)
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    }
}

@Composable
private fun ResearchSummary(t: PageCopy, run: JSONObject) {
    val status = run.text("status")
    val (label, tone) = when (status) {
        "starting" -> "Starting" to NessieTone.Accent
        "drafting" -> "Agreeing the brief" to NessieTone.Accent
        "running" -> "Researching" to NessieTone.Accent
        "completed" -> "Finished" to NessieTone.Success
        "failed" -> "Didn’t finish" to NessieTone.Danger
        else -> "Cancelled" to NessieTone.Neutral
    }
    val name = run.text("title").ifBlank { run.text("topic") }.ifBlank { t("Research") }
    NessieCardHeader(name, eyebrow = t("Research"), status = t(label), tone = tone)
    ResearchStageRows(t, run)
    val progress = run.optJSONObject("progress")
    if (status in setOf("starting", "running")) {
        if (progress != null) {
            if (!progress.isNull("percent")) NessieProgressBar(progress.optInt("percent") / 100f, t(label))
            CardText(progress.text("note"))
        }
        ResearchFacts(t, run)
    }
    if (status == "failed") CardText(run.obj("failure").text("message"))
    if (!run.isNull("sourceCount")) CardText(t("Sources: %lld", run.optInt("sourceCount")))
}

/** Everything a research offers: who is agreeing it, why it is stuck, its pages, files and brief. */
@Composable
internal fun ResearchResults(
    session: PageSession, run: JSONObject, actions: PageActions, refresh: () -> Unit, notice: Boolean = false,
) {
    val t = session.copy
    val user = readPage(session.route.owner, 0) { session.get("/api/auth/me") }.value?.obj("user")
    val me = user?.id.orEmpty()
    val admin = user?.researchStrings("roleIds").orEmpty().any { it in listOf("admin", "owner") }
    var again by remember(run.id) { mutableStateOf(false) }
    var replacing by remember(run.id) { mutableStateOf(false) }
    val requester = me.isNotEmpty() && run.text("requestedByUserId") == me
    val viewer = run.obj("viewer")
    val status = run.text("status")
    val reportKind = run.text("reportKind")
    val noun = t(when (reportKind) {
        "full" -> "full report"
        "summary" -> "research summary"
        else -> "report"
    })
    val summary = run.optJSONObject("summary")
    val report = run.optJSONObject("report")?.takeIf {
        it.text("pageId") != summary?.text("pageId") || it.text("spaceId") != summary?.text("spaceId")
    }
    if (!notice) {
        if (status == "drafting") CardText(t(when {
            run.obj("origin").text("kind") == "agent" -> "An agent is agreeing the brief with DeepWater."
            requester -> "You’re agreeing the brief with DeepWater."
            else -> "The brief is being agreed with DeepWater."
        }))
        if (status == "completed" && reportKind == "summary" && run.text("outputTier") != "summary") {
            CardText(t("Research summary (the full report could not be written)."))
        }
        if (status == "completed" && run.optBoolean("truncated")) {
            CardText(t("The %@ was too long to keep in full, so the end is missing.", noun))
        }
        val cancel = run.optJSONObject("cancelFailure")
        if (cancel != null && viewer.optBoolean("canCancel")) NessieNotice(t(cancelFailureText(cancel.text("code"))),
            tone = NessieTone.Danger)
    }
    ResearchBlocked(session, run, actions, refresh, requester, notice, admin) { replacing = true }
    if (summary != null) ResearchPageLink(session, t("Open summary"), summary)
    if (report != null) ResearchPageLink(session, t("Open the %@ in Documents", noun), report)
    ResearchFiles(session, run, actions)
    if (!notice) {
        val channel = run.obj("origin").text("channelId")
        val destination = if (channel.isEmpty()) "/knowledge-base/views/deep-water-research"
        else "/channels/" + segment(channel)
        val brief = if (status == "drafting" && viewer.optBoolean("canEdit")) "Continue the brief" else "View brief"
        CardLink(session, t(brief), cardQuery(destination, "research" to run.id))
    }
    val delivery = run.obj("delivery")
    val withdrawn = delivery.text("state") == "blocked" &&
        delivery.text("blockedReason") == "requester_identity_changed"
    if (status == "failed" && requester && run.obj("origin").text("kind") == "person" && !withdrawn) {
        NessieButton(t("Start again"), { again = true })
    }
    if (again || replacing) {
        ConversationResearch(session, researchRoute(run.obj("origin")), if (again) run.text("topic") else "",
            { again = false; replacing = false; refresh() }, actions, fresh = true,
            freshFor = if (replacing) run.id else "")
    }
}

@Composable
private fun ResearchPageLink(session: PageSession, title: String, page: JSONObject) {
    val space = page.text("spaceId")
    val pageId = page.text("pageId")
    if (space.isNotEmpty() && pageId.isNotEmpty()) {
        CardLink(session, title, cardQuery("/knowledge-base", "spaceId" to space, "pageId" to pageId))
    }
}

@Composable
private fun ResearchBlocked(
    session: PageSession, run: JSONObject, actions: PageActions, refresh: () -> Unit, requester: Boolean,
    notice: Boolean, admin: Boolean, replace: () -> Unit,
) {
    val delivery = run.obj("delivery")
    val reason = delivery.text("blockedReason")
    if (delivery.text("state") != "blocked" || reason.isEmpty()) return
    val t = session.copy
    val canRetry = run.obj("viewer").optBoolean("canRetryDelivery")
    var deliveryId by remember(run.id) { mutableStateOf(UUID.randomUUID().toString()) }
    if (!notice) NessieNotice(t(blockedText(reason, canRetry || requester)), tone = NessieTone.Warning)
    if (reason == "requester_identity_changed") {
        if (requester) NessieButton(t("New research"), replace)
        return
    }
    if (!canRetry) return
    NessieButton(t(if (actions.busy == "deliver") "Retrying…" else "Retry import"), enabled = actions.busy == null,
        onClick = {
            actions.submitRecovering("deliver", { error ->
                val refusal = researchRefusal(t, error, ResearchAction.Deliver, admin)
                if (!refusal.retrySame) deliveryId = UUID.randomUUID().toString()
                refusal.message
            }) {
                val path = "/api/v1/integrations/products/deep-water/research-runs/${segment(run.id)}"
                session.post("$path/deliver", cardJson("actionId" to deliveryId))
                deliveryId = UUID.randomUUID().toString()
                refresh()
            }
        })
}

private fun blockedText(reason: String, requester: Boolean) = when {
    reason == "knowledge_destination_unavailable" && requester ->
        "Its page in Documents was deleted or changed before the result could be saved. Retry import puts it back."
    reason == "ledger_unavailable" && requester ->
        "DeepWater couldn’t hand the report over just now. Retry import to try again."
    reason == "requester_identity_changed" && requester ->
        "Start a new research brief to continue. The permission for this one is no longer valid."
    reason == "requester_identity_changed" ->
        "The permission for this research is no longer valid. The requester needs to start a new brief."
    reason == "report_expired" -> "The report is no longer available to import."
    reason == "report_malformed" -> "The report couldn’t be read."
    else -> "The result couldn’t be saved to Documents yet. The person who asked for it can retry."
}

private fun cancelFailureText(code: String) = when (code) {
    "unavailable" -> "DeepWater could not be reached, so this research was not cancelled. Try again in a few minutes."
    "identity_required" ->
        "Your sign-in could not be confirmed, so this research was not cancelled. Sign in again, then try again."
    "not_ready" -> "DeepWater is not ready for this team right now, so this research was not cancelled."
    "forbidden" -> "DeepWater did not accept this cancellation, so the research is still open."
    else -> "DeepWater could not cancel this research, so it is still open. Try again."
}

@Composable
private fun ResearchFiles(session: PageSession, run: JSONObject, actions: PageActions) {
    val t = session.copy
    val path = "/api/v1/integrations/products/deep-water/research-runs/${segment(run.id)}"
    val artifacts = run.obj("artifacts")
    val clipboard = LocalClipboardManager.current
    val name = researchFileName(run)
    if (artifacts.optBoolean("report")) {
        val summaryOnly = run.text("reportKind") == "summary"
        SavePageFile(session, actions, t(if (summaryOnly) "Download summary (.md)" else "Download report (.md)"),
            "$path/artifacts/report.md", name + if (summaryOnly) "-summary.md" else ".md")
    }
    if (artifacts.optBoolean("sources")) {
        SavePageFile(session, actions, t("Download sources (.csv)"), "$path/artifacts/sources.csv", "$name.csv")
    }
    if (artifacts.optBoolean("report")) {
        NessieButton(t("Copy markdown"), enabled = actions.busy == null, onClick = {
            actions.submit("copy", t("The report couldn’t be read for copying. Try again.")) {
                val markdown = session.get("$path/artifacts/report").text("markdown")
                if (markdown.isBlank()) throw PageFailure("EMPTY_RESEARCH_REPORT")
                clipboard.setText(AnnotatedString(markdown))
            }
        })
    }
    CardLink(session, t("Open on research.deepwater.live"),
        run.text("publicUrl").takeIf { it.startsWith("https://") }.orEmpty())
}

/** A download's file name: the title or question, lower-cased and dashed, as the web names it. */
private fun researchFileName(run: JSONObject): String {
    val source = run.text("title").trim().ifEmpty { run.text("topic") }
    val folded = java.text.Normalizer.normalize(source, java.text.Normalizer.Form.NFD).lowercase()
    val base = folded.replace(Regex("\\p{M}+"), "").replace(Regex("[^a-z0-9]+"), "-").trim('-').take(80)
    return base.trimEnd('-').ifEmpty { "deepwater-research" }
}
