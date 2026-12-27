package works.nessie.chat

import android.icu.text.MeasureFormat
import android.icu.util.Measure
import android.icu.util.MeasureUnit
import android.text.format.DateUtils
import androidx.compose.runtime.*
import org.json.JSONObject
import java.util.Locale
import works.nessie.ui.*

/**
 * DeepCRM's `input_required` answer: its own words, which agent asked for whom and in which team, the tool and its
 * arguments, who may answer, and what became of it once it is settled.
 */
@Composable
internal fun ApprovalDeepCrm(
    card: ConversationCard, approval: JSONObject, status: String, active: Boolean, enabled: Boolean,
    refusals: Int, decide: (Boolean, Int?, String) -> Unit,
) {
    val t = card.t
    val context = approval.obj("context").obj("deepCrm")
    val kind = context.text("kind")
    if (kind !in setOf("confirm", "approval") || context.text("tool").isBlank() ||
        context.opt("argumentsSummary") !is String) {
        NessieNotice(t("This request could not be read."), tone = NessieTone.Danger)
        return
    }
    val team = context.text("teamName").ifBlank { t("this team") }
    CardText(context.text("message"))
    NessieText(t("%1$@ · asked by %2$@ · in DeepCRM for %3$@", context.text("agentName"),
        context.text("requesterName").ifBlank { t("someone") }, team))
    NessieListRow(context.text("tool"), subtitle = context.text("argumentsSummary"), subtitleLines = Int.MAX_VALUE)
    if (active) DeepCrmAnswer(card, context, team, enabled, refusals, decide)
    else DeepCrmOutcome(card, approval, status, kind == "confirm", team)
}

/** The resolve route's own refusals, in the card's words: the standing moved since the card read it. */
internal fun deepCrmRefusal(card: ConversationCard, context: JSONObject?, code: String): String? {
    if (context == null) return null
    val t = card.t
    return when (code) {
        "DEEPCRM_SIGN_IN_REQUIRED" -> t("Sign in with UnlikeOtherAI in %@ to answer this.",
            context.text("teamName").ifBlank { t("this team") })
        "DEEPCRM_APPROVER_MUST_DIFFER" -> t("You asked for this; someone else must approve it.")
        "DEEPCRM_APPROVER_ROLE_REQUIRED", "APPROVER_REQUIRED" -> whoMayDecide(card, context)
        else -> null
    }
}

/** Who may decide, always said. */
private fun whoMayDecide(card: ConversationCard, context: JSONObject): String {
    val t = card.t
    val name = context.text("requesterName")
    val confirm = context.text("kind") == "confirm"
    val owner = context.text("requiredRole") == "owner"
    if (name.isBlank()) return t(when {
        confirm -> "Only the person who requested this can confirm it."
        owner -> "A different team owner must approve this."
        else -> "A different team admin or owner must approve this."
    })
    return t(when {
        confirm -> "Only %@ can confirm this."
        owner -> "Only a team owner other than %@ approves this."
        else -> "A team admin or owner other than %@ approves this."
    }, name)
}

@Composable
private fun DeepCrmAnswer(
    card: ConversationCard, context: JSONObject, team: String, enabled: Boolean, refusals: Int,
    decide: (Boolean, Int?, String) -> Unit,
) {
    val t = card.t
    val confirm = context.text("kind") == "confirm"
    val actions = rememberActions()
    var note by remember { mutableStateOf("") }
    LaunchedEffect(refusals) { if (refusals > 0) actions.refresh() }
    CardRead(card, "/api/v1/integrations/products", actions, requireCurrent = true) { wire ->
        val viewer = wire.rows("data").firstOrNull { it.text("slug") == "deep-crm" }
            ?.obj("crm")?.optJSONObject("viewer")
        if (viewer == null || viewer.opt("signedIn") !is Boolean) {
            NessieNotice(t("DeepCRM's state for this team could not be read."), tone = NessieTone.Danger)
            NessieButton(t("Try again"), onClick = actions::refresh)
            return@CardRead
        }
        val role = viewer.text("role")
        // DeepCRM's standing is the viewer's sign-in for the team they are in, which must be the request's team.
        val signedIn = viewer.optBoolean("signedIn") &&
            context.text("teamId").equals(card.session.route.team, ignoreCase = true)
        val requester = context.text("requesterUserId").equals(card.session.route.user, ignoreCase = true)
        val allowedRole = role == "owner" || role == "admin" && context.text("requiredRole") != "owner"
        val signInFirst = t("Sign in with UnlikeOtherAI in %@ to answer this.", team)
        val refusal = when {
            confirm && !requester -> whoMayDecide(card, context)
            !confirm && requester -> t("You asked for this; someone else must approve it.")
            !signedIn -> signInFirst
            !confirm && !allowedRole -> whoMayDecide(card, context)
            else -> null
        }
        val who = whoMayDecide(card, context)
        if (refusal != null && refusal != who) CardText(who, NessieTextRole.Footnote, NessieColorRole.InkMuted)
        CardText(refusal ?: who, NessieTextRole.Footnote, NessieColorRole.InkMuted)
        if (!confirm && refusal == null) {
            NessieTextField(note, { note = it }, t("Note (optional)"), enabled = enabled, maxLength = 2000)
        }
        NessieButtonRow {
            NessieButton(t(if (confirm) "Confirm" else "Approve"), enabled = enabled && refusal == null,
                onClick = { decide(true, null, if (confirm) "" else note) })
            NessieButton(t(if (confirm) "Don't" else "Reject"), enabled = enabled && refusal == null,
                onClick = { decide(false, null, if (confirm) "" else note) })
        }
    }
}

/** The line a decided card keeps: who decided and when, or why nobody could. */
@Composable
private fun DeepCrmOutcome(
    card: ConversationCard, approval: JSONObject, status: String, confirm: Boolean, team: String,
) {
    val t = card.t
    val note = approval.text("resolutionNote").trim()
    val resolver = approval.text("resolverId")
    val mine = resolver.equals(card.session.route.user, ignoreCase = true)
    val by = (if (mine) "" else resolverName(card, resolver)).ifBlank { t("someone") }
    val at = decidedAt(approval)
    val line = when (status) {
        "approved" -> if (mine) "" else t(
            if (confirm) "Confirmed by %1$@ · %2$@" else "Approved by %1$@ · %2$@", by, at)
        "rejected" -> if (mine) "" else t(
            if (confirm) "Declined by %1$@ · %2$@" else "Rejected by %1$@ · %2$@", by, at)
        "expired" -> when (note) {
            "tool_changed" -> t("DeepCRM changed this tool before anyone decided")
            "team_off" -> t("DeepCRM was turned off for %@ before anyone decided", team)
            else -> t("Nobody decided within %@", waited(approval) ?: t("the time allowed"))
        }
        else -> t("No longer waiting for a decision.")
    }
    CardText(line, NessieTextRole.Footnote)
    if (status == "rejected") CardText(note, NessieTextRole.Footnote, NessieColorRole.InkMuted)
}

/** The display name of the person who answered a request; empty while unread or when they are not in the team. */
@Composable
internal fun resolverName(card: ConversationCard, resolver: String): String {
    if (resolver.isBlank()) return ""
    val actions = rememberActions()
    val people = readPage(resolver, actions.version) { card.session.page("/api/v1/identity/users") }
    return people.value?.rows("data")?.firstOrNull { it.id.equals(resolver, ignoreCase = true) }
        ?.text("displayName").orEmpty()
}

/** "5 minutes ago", in the reader's language; empty for a time that cannot be read. */
internal fun decidedAt(approval: JSONObject): String =
    parseTime(approval.text("resolvedAt"))?.time?.let { DateUtils.getRelativeTimeSpanString(it).toString() }.orEmpty()

private fun waited(approval: JSONObject): String? {
    val start = parseTime(approval.text("createdAt"))?.time ?: return null
    val end = parseTime(approval.text("expiresAt"))?.time ?: return null
    val minutes = (end - start) / 60_000
    if (minutes <= 0) return null
    val format = MeasureFormat.getInstance(Locale.getDefault(), MeasureFormat.FormatWidth.WIDE)
    return format.format(
        if (minutes >= 60) Measure((minutes + 30) / 60, MeasureUnit.HOUR) else Measure(minutes, MeasureUnit.MINUTE))
}
