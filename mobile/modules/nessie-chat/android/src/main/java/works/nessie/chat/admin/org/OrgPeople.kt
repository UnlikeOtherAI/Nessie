package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** The team a roster is of. */
internal data class OrgTeamRef(val id: String, val name: String) {
    /** The query that names this team; the first or a later one of an address. */
    fun query(first: Boolean = true) = (if (first) "?team=" else "&team=") + adminQuery(id)
}

/**
 * People: the team's roster, and the whole organisation's for whoever administers it.
 * The organisation's binding decides whose rows these are, never the session.
 */
@Composable
internal fun OrgPeople(session: AdminSession) = OrgScreen(session, session.adminText("operations.adminPages.people")) {
    val accessFailure = session.adminText("settings.organization.accessLoadFailed")
    val teamsFailure = session.adminText("settings.organization.teamsLoadFailed")
    OrgLoaded(session, "/api/v1/identity/organizations/current", accessFailure) { answer, _ ->
        val organization = answer.obj("data")
        if (session.viewer.teamId.isEmpty()) Roster(session, organization, null)
        else OrgLoaded(session, "/api/v1/identity/teams", teamsFailure) { teams, _ ->
            Roster(session, organization, teams.rows("data").firstOrNull { it.text("id") == session.viewer.teamId })
        }
    }
}

@Composable
private fun Roster(session: AdminSession, organization: JSONObject, record: JSONObject?) {
    val bound = organization.optBoolean("nameManagedExternally")
    val whole = if (bound) organization.obj("administration").text("status") == "allowed"
        else session.viewer.isOwnerOrAdmin
    val wide = record?.optBoolean("organizationWide") == true
    val team = record?.takeIf { !wide }?.let { OrgTeamRef(it.text("id"), it.text("name")) }
    when {
        team == null && !whole && wide -> NessieSection {
            NessieListRow(record?.text("name").orEmpty(),
                subtitle = session.adminText("operations.adminPages.organizationWidePeople", "organization" to
                    organization.text("name").ifEmpty { session.adminText("operations.adminPages.organisation") }),
                leading = NessieRowLeading.Icon(NessieIconName.Users), subtitleLines = 5)
        }
        team == null && !whole -> NessieEmptyState(session.adminText("operations.adminPages.peopleRefusal"),
            icon = NessieIconName.Lock)
        bound -> OrgRoster(session, whole, team)
        else -> OrgLocalPeople(session, whole, team)
    }
}

/** How somebody is named and drawn in a roster. */
internal object OrgPerson {
    /** What they call themselves, unless that is only their address; then the address made readable. */
    fun name(displayName: String, email: String): String? {
        val asserted = displayName.trim()
        return if (asserted.isNotEmpty() && !isAddress(asserted)) asserted else readable(email.ifEmpty { asserted })
    }

    fun name(session: AdminSession, person: JSONObject): String =
        name(person.text("displayName"), person.text("email")) ?: session.adminText("settings.members.unnamed")

    private fun readable(email: String): String? =
        email.trim().substringBeforeLast('@').substringBefore('+').split('.', '_', '-', ' ').filter(String::isNotEmpty)
            .joinToString(" ") { word -> word.replaceFirstChar(Char::uppercase) }.ifEmpty { null }

    private fun isAddress(value: String): Boolean {
        val parts = value.split('@')
        return parts.size == 2 && parts.none(String::isEmpty) && value.none(Char::isWhitespace)
    }

    /** Whether an invitation can be sent there. */
    fun reachable(email: String): Boolean {
        val domain = email.substringAfterLast('@')
        return isAddress(email) && '.' in domain && !domain.startsWith(".") && !domain.endsWith(".")
    }

    fun isAdministrator(role: String): Boolean = role == "owner" || role == "admin"

    fun role(session: AdminSession, role: String): String =
        OrgWords.optional("settings.members.roles.$role", session.adminText("settings.members.roles.${role}")) ?: role

    /** The picture relays that may answer. The one by subject only serves the working team's roster. */
    fun pictures(person: JSONObject, team: Boolean): List<String> {
        val user = person.text("userId")
        val subject = person.text("uoaSub")
        return when {
            user.isNotEmpty() -> listOf("/api/v1/identity/users/${segment(user)}/avatar")
            team && subject.isNotEmpty() -> listOf("/api/v1/identity/team/members/${segment(subject)}/avatar")
            else -> emptyList()
        }
    }

    fun teams(person: JSONObject, none: String): String =
        person.rows("teams").joinToString(", ") { it.text("name") }.ifEmpty { none }
}

/** Supervision copy, which a family reads in its own words. */
internal class OrgCopy(private val session: AdminSession) {
    val family = session.viewer.teamInterface == "family"

    fun supervision(key: String, vararg values: Pair<String, Any?>): String =
        if (family) session.adminText("family-shell.supervision.${key}", *values)
        else session.adminText("settings.supervision.${key}", *values)

    fun rules(key: String, vararg values: Pair<String, Any?>): String =
        if (family) session.adminText("family-shell.memberRules.${key}", *values)
        else session.adminText("settings.memberRules.${key}", *values)

    fun allowed(count: Int): String =
        if (family) OrgWords.adminPlural("family-shell.memberRules.allowed.some", session, count)
        else OrgWords.adminPlural("settings.memberRules.allowed.some", session, count)

    /** A family knows its assistant by one name. */
    fun agent(agent: JSONObject): String {
        val assistant = agent.text("agentKind") == "personal_assistant" || agent.optBoolean("personalAssistant")
        return if (family && assistant) session.adminText("family-shell.helpers.nessie") else agent.text("name")
    }
}

/** Where a list the server pages by cursor stands. */
private data class Walk(
    val cursor: String = "", val backward: Boolean = false, val page: Int = 0, val size: Int = 25,
) {
    /** The page [next] names, by the cursors this page's [meta] gives. */
    fun turned(next: Int, meta: JSONObject): Walk {
        val back = next < page
        val target = meta.text(if (back) "prevCursor" else "nextCursor")
        return when {
            target.isNotEmpty() -> copy(cursor = target, backward = back, page = maxOf(0, next))
            // The row a page began at may be gone. The first page is always there.
            back -> Walk(size = size)
            else -> this
        }
    }
}

/** A list the server pages by cursor. [path] carries the filters; another path starts at the first page. */
@Composable
internal fun OrgCursorPages(
    session: AdminSession,
    path: String,
    failure: String? = null,
    refusal: (Throwable) -> String? = { null },
    content: @Composable (JSONObject, () -> Unit) -> Unit,
) = key(path) {
    var walk by remember { mutableStateOf(Walk()) }
    val address = path + (if ('?' in path) "&" else "?") +
        "direction=" + (if (walk.backward) "backward" else "forward") + "&limit=" + walk.size +
        if (walk.cursor.isEmpty()) "" else "&cursor=" + adminQuery(walk.cursor)
    OrgLoaded(session, address, failure, refusal = refusal) { answer, reload ->
        val meta = answer.obj("meta")
        val total = meta.orgNumber("total")?.toInt()
        val count = total?.let { (it + walk.size - 1) / walk.size }
            ?: (walk.page + if (meta.optBoolean("hasMore")) 2 else 1)
        content(answer, reload)
        AdminPager(session, walk.page + 1, maxOf(count, walk.page + 1), total, walk.size,
            onPage = { walk = walk.turned(it - 1, meta) }) { walk = Walk(size = it) }
    }
}

/** Whether a refusal is about a seat, which [OrgSeatProblem] explains. */
private fun explainsSeat(failure: Throwable?): Boolean = failure != null && when (failure.orgCode) {
    "SEAT_CAPACITY_EXCEEDED" -> failure.orgStatus == 409
    "BILLING_SETUP_REQUIRED", "MEMBER_BILLING_REQUIRED" -> failure.orgStatus == 402
    "SEAT_PAYMENT_REQUIRED" -> failure.orgStatus == 402 || failure.orgStatus == 409
    else -> false
}

/** A refused write: a seat problem explains itself, anything else says what the server said. */
@Composable
internal fun OrgSeatProblem(session: AdminSession, action: OrgAction, leave: () -> Unit) {
    val failure = action.failure
    if (failure != null && explainsSeat(failure)) SeatNotice(session, failure, leave) else OrgProblem(session, action)
}

/** Why a seat could not be given, and who can settle it. */
@Composable
private fun SeatNotice(session: AdminSession, failure: Exception, leave: () -> Unit) {
    var manages by remember { mutableStateOf<Boolean?>(null) }
    LaunchedEffect(session) {
        manages = try {
            session.get("/api/v1/billing-platform/billing/capability?locale=" + session.orgBillingLocale())
                .optBoolean("canManageBilling")
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            false
        }
    }
    val code = failure.orgCode
    val title = if (manages != true) session.adminText("settings.members.invite.accessProblem") else when (code) {
        "BILLING_SETUP_REQUIRED" -> session.adminText("settings.members.invite.setupRequired")
        "MEMBER_BILLING_REQUIRED" -> session.adminText("settings.members.invite.billingReviewRequired")
        "SEAT_PAYMENT_REQUIRED" -> session.adminText("settings.members.invite.paymentRequired")
        else -> session.adminText("settings.members.invite.seatsFull")
    }
    val recovery = when {
        manages == null -> session.adminText("common.loading")
        manages == false -> session.adminText("settings.members.invite.contactAdministrator")
        code == "BILLING_SETUP_REQUIRED" -> session.adminText("settings.members.invite.setupRecovery")
        code == "MEMBER_BILLING_REQUIRED" -> session.adminText("settings.members.invite.billingReviewRecovery")
        code == "SEAT_PAYMENT_REQUIRED" -> session.adminText("settings.members.invite.paymentRecovery")
        else -> session.adminText("settings.members.invite.seatRecovery")
    }
    NessiePageMargin {
        NessieNotice(recovery, title = title, tone = NessieTone.Warning) {
            if (manages == true) {
                NessieButton(session.adminText("settings.members.invite.reviewBilling"), {
                    leave()
                    session.open("/admin/billing")
                }, size = NessieButtonSize.Compact)
                if (code == "SEAT_CAPACITY_EXCEEDED") NessieButton(
                    session.adminText("billing.recovery.contactSupport"),
                    { session.openExternal("mailto:support@nessie.works") }, size = NessieButtonSize.Compact)
            }
        }
    }
}
