package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** What every billing read and write of the organisation shares. */
internal object OrgBillings {
    const val BASE = "/api/v1/billing-platform/billing"
    private val stale = setOf("BILLING_CONTEXT_REQUIRED", "BILLING_CONTEXT_STALE", "BILLING_CONTEXT_INVALID")

    /** A billing route, asked in the person's language. */
    fun path(session: AdminSession, tail: String): String =
        BASE + tail + (if ('?' in tail) "&" else "?") + "locale=" + session.orgBillingLocale()

    /** A refusal UnlikeOtherAI names is said in its own words. */
    fun message(session: AdminSession, error: Throwable): String {
        val code = error.orgCode
        val named = if (code.isEmpty()) null
            else OrgWords.optional("billing.errors.$code", session.adminText("billing.errors.${code}"))
        return named ?: session.orgMessage(error, session.adminText("billing.statement.actionError"))
    }

    /** The options on screen were made for a billing state that has moved on. */
    fun isStale(failure: Throwable?): Boolean = failure != null && failure.orgCode in stale

    /** The billing state an action was offered for, sent back with it. */
    fun context(action: JSONObject): JSONObject {
        val context = action.obj("request").obj("body").text("billing_context")
        return if (context.isEmpty()) JSONObject() else orgBody("billing_context" to context)
    }

    fun asOf(session: AdminSession, raw: String): String =
        session.adminText("billing.overview.asOf", "time" to OrgFormat.moment(session, raw))

    /** "Live billing" or "Sandbox"; null for a mode this app does not know. */
    fun mode(session: AdminSession, mode: String): String? = when (mode) {
        "live" -> session.adminText("billing.overview.live")
        "sandbox" -> session.adminText("billing.overview.sandbox")
        else -> null
    }

    /** What a billing history says about its mode. A family has one account, so only a trial is worth a line. */
    fun historyMode(session: AdminSession, mode: String): String? =
        if (session.viewer.teamInterface == "family" && mode == "live") null else mode(session, mode)

    /** The sentence under a billing history, about an organisation's teams. A family has none. */
    fun historyIntro(session: AdminSession, words: String): String? =
        if (session.viewer.teamInterface == "family") null else words
}

/** Mounts [content] only for somebody UnlikeOtherAI says manages this organisation's billing. */
@Composable
internal fun OrgBillingGate(
    session: AdminSession, failure: String, denied: String, content: @Composable () -> Unit,
) = OrgLoaded(session, OrgBillings.path(session, "/capability"), failure) { answer, _ ->
    if (answer.obj("data").optBoolean("canManageBilling")) content()
    else NessieEmptyState(denied, icon = NessieIconName.Lock)
}

/** One part of a billing answer. Parts fail on their own, and an unconfirmed one says why instead of a figure. */
@Composable
internal fun OrgBillingPart(
    session: AdminSession, title: String, part: JSONObject, reload: () -> Unit,
    content: @Composable (JSONObject) -> Unit,
) {
    if (part.text("state") == "confirmed") {
        content(part.obj("data"))
        return
    }
    val unavailable = part.text("state") == "unavailable"
    NessiePageMargin {
        NessieNotice(part.text("message"), title = title,
            tone = if (unavailable) NessieTone.Danger else NessieTone.Warning) {
            if (unavailable) NessieButton(session.adminText("billing.cycles.retry"), reload,
                variant = NessieButtonVariant.Plain, size = NessieButtonSize.Compact)
        }
    }
}

/**
 * Credits and billing: the organisation's for its managers, the team's usage for whoever may read it, and a
 * way to ask for credits for everybody else.
 */
@Composable
internal fun OrgBilling(session: AdminSession) {
    var teamOnly by remember { mutableStateOf(false) }
    OrgScreen(session, if (teamOnly) session.adminText("billing.teamUsage.title")
        else session.adminText("billing.page.creditsAndBillingTitle")) {
        OrgLoaded(session, OrgBillings.path(session, "/capability"),
            session.adminText("billing.recovery.unavailable")) { answer, _ ->
            val reads = answer.obj("data").optBoolean("canReadTeamUsage")
            LaunchedEffect(reads) { teamOnly = reads }
            when {
                answer.obj("data").optBoolean("canManageBilling") -> OrgBillingManager(session)
                reads -> TeamUsage(session)
                else -> AskForCredits(session)
            }
        }
    }
}

@Composable
private fun AskForCredits(session: AdminSession) {
    val action = rememberOrgAction()
    var delivered by remember { mutableStateOf<Boolean?>(null) }
    OrgNote(session.adminText("billing.overview.managerOnly"))
    if (delivered == true) {
        OrgNote(session.adminText("billing.credits.fundingRequestDelivered"), NessieTone.Success)
        return
    }
    OrgButton(if (action.busy) session.adminText("billing.credits.fundingRequestSending")
        else session.adminText("billing.credits.askForCredits"), primary = true, loading = action.busy) {
        delivered = null
        action.run("ask", { OrgBillings.message(session, it) }) {
            delivered = session.post(OrgBillings.path(session, "/credits/funding-request")).optBoolean("delivered")
        }
    }
    if (delivered == false) {
        OrgNote(session.adminText("billing.credits.fundingRequestNotDelivered"), NessieTone.Warning)
    }
    OrgProblem(session, action)
}

/** What the selected team used, from UnlikeOtherAI's records. */
@Composable
private fun TeamUsage(session: AdminSession) = OrgLoaded(session, OrgBillings.path(session, "/team-overview"),
    session.adminText("billing.teamUsage.unavailable")) { answer, reload ->
    val data = answer.obj("data")
    val parts = data.obj("sections")
    NessieSection {
        NessieListRow(data.obj("team").text("name"), subtitle = data.text("description"),
            meta = data.obj("period").text("month"), leading = NessieRowLeading.Icon(NessieIconName.Team),
            subtitleLines = 6)
    }
    val activity = parts.obj("activity")
    OrgBillingPart(session, session.adminText("billing.teamUsage.activity"), activity, reload) { calls ->
        NessieSection(title = session.adminText("billing.teamUsage.activity"),
            footer = activity.text("message") + " " + OrgBillings.asOf(session, calls.text("as_of"))) {
            NessieValueRow(calls.obj("recorded_calls").text("label"), calls.obj("recorded_calls").text("display"))
        }
    }
    val recorded = parts.obj("recorded_credit_usage")
    OrgBillingPart(session, session.adminText("billing.teamUsage.recorded"), recorded, reload) { usage ->
        val sources = usage.rows("sources")
        NessieSection(title = session.adminText("billing.teamUsage.recorded"),
            footer = recorded.text("message") + " " + OrgBillings.asOf(session, usage.text("as_of"))) {
            if (sources.isEmpty()) NessieListRow(session.adminText("billing.teamUsage.empty"))
            sources.forEachIndexed { index, source ->
                key(index) {
                    val waived = source.obj("waived_usage")
                    NessieListRow(source.text("label"), subtitle = if (waived.text("credits") == "0") null
                        else session.adminText("billing.teamUsage.waived") + " · " + waived.text("display"),
                        accessory = NessieRowAccessory.Value(source.obj("recorded_usage").text("display")))
                }
            }
        }
    }
    val retained = parts.obj("retained_credits")
    OrgBillingPart(session, session.adminText("billing.teamUsage.retained"), retained, reload) { history ->
        val records = history.rows("records")
        NessieSection(title = session.adminText("billing.teamUsage.retained"), footer = retained.text("message")) {
            if (records.isEmpty()) NessieListRow(session.adminText("billing.teamUsage.empty"))
            records.forEachIndexed { index, record ->
                key(index) {
                    NessieListRow(record.text("label"),
                        subtitle = OrgFormat.moment(session, record.text("recorded_at")),
                        accessory = NessieRowAccessory.Value(record.obj("recorded_balance").text("display")))
                }
            }
        }
    }
}
