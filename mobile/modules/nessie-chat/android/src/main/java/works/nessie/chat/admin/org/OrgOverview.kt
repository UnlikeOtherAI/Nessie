package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** What needs a decision. Each row opens the page where it is decided. */
@Composable
internal fun OrgOverview(session: AdminSession) = OrgScreen(session, session.adminText("dashboards.overview.title")) {
    if (session.viewer.isOwnerOrAdmin) OrgDecisions(session)
    else OrgLoaded(session, "/api/v1/identity/organizations/current") { answer, _ ->
        if (answer.obj("data").obj("administration").text("status") == "allowed") OrgDecisions(session)
        else NessieEmptyState(session.adminText("dashboards.overview.accessDenied"), icon = NessieIconName.Lock)
    }
}

/** UnlikeOtherAI's word on the credit balance, which the server's own list does not carry. */
private class OrgCreditAttention(
    val pending: Boolean = false,
    val unchecked: Boolean = false,
    val message: String? = null,
    val kinds: List<String> = emptyList(),
)

private class OrgDecision(val title: String, val detail: String, val href: String, val stopped: Boolean)

@Composable
private fun OrgDecisions(session: AdminSession) {
    var teams by remember { mutableStateOf(emptyMap<String, String>()) }
    var credits by remember { mutableStateOf(OrgCreditAttention(pending = session.viewer.isUoa)) }
    LaunchedEffect(session) {
        try {
            teams = session.envelope("/api/v1/identity/teams").rows("data")
                .associate { it.text("id") to it.text("name") }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // The rows fall back to "A team".
        }
    }
    LaunchedEffect(session) { if (session.viewer.isUoa) credits = readCredits(session) }
    OrgLoaded(session, "/api/v1/billing-platform/admin/overview",
        failure = session.adminText("dashboards.overview.loadFailed")) { answer, _ ->
        val data = answer.obj("data")
        val unavailable = data.orgStrings("unavailable")
        val rows = data.rows("items").map { decision(session, teams, it) } +
            creditRows(session, credits.kinds)
        if (unavailable.isNotEmpty()) OrgNote(unchecked(session, unavailable), NessieTone.Warning)
        if (credits.unchecked) {
            OrgNote(credits.message ?: session.adminText("billing.overview.attentionUnavailable"), NessieTone.Warning)
            NessieSection {
                NessieListRow(session.adminText("billing.page.creditsAndBillingTitle"),
                    leading = NessieRowLeading.Icon(NessieIconName.Pricing), accessory = NessieRowAccessory.Chevron,
                    onClick = { session.open("/admin/billing") })
            }
        }
        if (rows.isNotEmpty()) NessieSection(title = session.adminText("dashboards.overview.needsDecision")) {
            for (row in rows.filter { it.stopped } + rows.filter { !it.stopped }) key(row.title) {
                NessieListRow(row.title, subtitle = row.detail,
                    leading = NessieRowLeading.Dot(if (row.stopped) NessieTone.Danger else NessieTone.Warning),
                    accessory = NessieRowAccessory.Chevron, titleLines = 3, subtitleLines = 4,
                    onClick = { session.open(row.href) })
            }
        }
        if (credits.pending) NessieSpinner(label = session.adminText("dashboards.overview.loading"))
        else if (rows.isEmpty() && !credits.unchecked) NessieEmptyState(
            session.adminText("dashboards.overview.emptyTitle"),
            message = session.adminText("dashboards.overview.emptyDetail"), icon = NessieIconName.Check)
    }
}

private suspend fun readCredits(session: AdminSession): OrgCreditAttention = try {
    val locale = "?locale=" + session.orgBillingLocale()
    if (!session.get("/api/v1/billing-platform/billing/capability$locale").optBoolean("canManageBilling")) {
        OrgCreditAttention()
    } else {
        val attention = session.get("/api/v1/billing-platform/billing/overview$locale")
            .obj("sections").obj("attention")
        if (attention.text("state") == "confirmed") OrgCreditAttention(
            kinds = attention.rows("data").map { it.text("kind") })
        else OrgCreditAttention(unchecked = true, message = attention.text("message").ifEmpty { null })
    }
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (_: Exception) {
    OrgCreditAttention(unchecked = true)
}

private fun unchecked(session: AdminSession, parts: List<String>): String = when {
    parts.size > 1 -> session.adminText("dashboards.overview.unchecked.multiple")
    parts.first() == "invitations" -> session.adminText("dashboards.overview.unchecked.invitations")
    else -> session.adminText("dashboards.overview.unchecked.automaticAccess")
}

private fun creditRows(session: AdminSession, kinds: List<String>): List<OrgDecision> = when {
    "credits_exhausted" in kinds -> listOf(OrgDecision(session.adminText("dashboards.overview.credits.zero"),
        session.adminText("dashboards.overview.credits.zeroDetail"), "/admin/billing", stopped = true))
    kinds.any { it in setOf("payment_action_required", "card_expired", "auto_top_up_paused") } -> listOf(
        OrgDecision(session.adminText("dashboards.overview.credits.topUp"),
            session.adminText("dashboards.overview.credits.topUpDetail"), "/admin/billing", stopped = false))
    else -> emptyList()
}

private fun decision(session: AdminSession, teams: Map<String, String>, item: JSONObject): OrgDecision {
    fun label(value: Int) = OrgFormat.number(session, value.toDouble())
    val count = item.optInt("count")
    val counted = "countLabel" to label(count)
    val teamId = item.text("teamId")
    val team = "teamName" to (teams[teamId] ?: session.adminText("dashboards.overview.teamPlaceholder"))
    return when (item.text("kind")) {
        "invitations_waiting" -> {
            val awaiting = item.optInt("awaitingApproval")
            OrgDecision(
                if (item.optBoolean("capped")) session.adminText("dashboards.overview.invitations.capped", counted)
                else OrgWords.adminPlural("dashboards.overview.invitations.title", session, count, counted),
                if (awaiting > 0) session.adminText("dashboards.overview.invitations.approvalWaiting",
                    "countLabel" to label(awaiting))
                else session.adminText("dashboards.overview.invitations.manage"),
                "/admin/people?tab=pending", stopped = false)
        }
        "schedules_stopped" -> {
            val signIn = item.optInt("needsSignIn")
            val trigger = item.text("triggerId")
            OrgDecision(OrgWords.adminPlural("dashboards.overview.schedules.title", session, count, counted),
                if (signIn == 0) OrgWords.adminPlural("dashboards.overview.schedules.runAgain", session, count, counted)
                else OrgWords.adminPlural("dashboards.overview.schedules.signIn", session, signIn,
                    "countLabel" to label(signIn)),
                when {
                    trigger.isNotEmpty() -> "/admin/automations/triggers/" + segment(trigger)
                    signIn == 0 -> "/admin/automations?status=error"
                    else -> "/admin/automations"
                }, stopped = true)
        }
        "work_waiting_for_computer" -> {
            val tickets = item.optInt("tickets")
            OrgDecision(OrgWords.adminPlural("dashboards.overview.computer.title", session, tickets,
                "countLabel" to label(tickets), "triggerName" to item.text("triggerName")),
                session.adminText("dashboards.overview.computer.detail"),
                "/admin/automations/triggers/${segment(item.text("triggerId"))}#machine-access", stopped = true)
        }
        "accounts_need_attention" -> OrgDecision(
            if (teamId.isEmpty()) OrgWords.adminPlural("dashboards.overview.accounts.companyTitle", session, count,
                counted)
            else OrgWords.adminPlural("dashboards.overview.accounts.teamTitle", session, count, counted, team),
            OrgWords.adminPlural("dashboards.overview.accounts.detail", session, count, counted),
            "/admin/connections", stopped = true)
        "automatic_access_needs_reauthorization" -> {
            val rule = item.text("ruleId")
            OrgDecision(OrgWords.adminPlural("dashboards.overview.automaticAccess.title", session, count, counted),
                session.adminText("dashboards.overview.automaticAccess.detail"), "/admin/people?tab=automatic" +
                    if (rule.isEmpty()) "" else "&automaticMembershipRule=" + adminQuery(rule), stopped = true)
        }
        "deep_crm_sync_needs_reauthorization" -> OrgDecision(
            if (teamId.isEmpty()) OrgWords.adminPlural("dashboards.overview.deepCrm.title", session, count, counted)
            else session.adminText("dashboards.overview.deepCrm.teamTitle", team),
            session.adminText("dashboards.overview.deepCrm.detail"), "/admin/apps/deep-crm", stopped = true)
        else -> {
            val agents = item.optInt("agents")
            val words = arrayOf<Pair<String, Any?>>(team, "countLabel" to label(agents),
                "agentCountLabel" to label(agents), "modelCountLabel" to label(item.optInt("models")))
            OrgDecision(
                if (teamId.isEmpty()) OrgWords.adminPlural("dashboards.overview.models.title", session, agents, *words)
                else OrgWords.adminPlural("dashboards.overview.models.teamTitle", session, agents, *words),
                session.adminText("dashboards.overview.models.detail"), "/admin/models", stopped = false)
        }
    }
}
