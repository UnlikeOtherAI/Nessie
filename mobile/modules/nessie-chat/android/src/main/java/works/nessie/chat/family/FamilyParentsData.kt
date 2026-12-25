package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import java.util.Date
import works.nessie.ui.*

/**
 * How a family names a member: a team admin is a parent, a supervised member a child, anyone else a
 * grown-up (`useFamilyMembers.ts`). [key] is the web's word for the group.
 */
internal enum class FamilyMemberRole(val key: String) { Parent("parent"), GrownUp("grown-up"), Child("child") }

/** Every family plan includes this many grown-ups; children are free. */
internal const val FAMILY_INCLUDED_GROWN_UPS = 2

internal val familyParentRoles = setOf("owner", "admin")
internal val familyAgeBands = listOf("under-6", "6-7", "8-9", "10-12", "13-15", "16-17")

internal data class FamilyMember(
    /** Stable per row: the sign-in provider's subject, the local id otherwise. */
    val id: String,
    val userId: String,
    val subject: String,
    val name: String,
    val email: String,
    val role: FamilyMemberRole,
    val ageBand: String,
    val isSelf: Boolean,
    val colour: String,
)

/** An invitation nobody has answered or withdrawn yet. */
internal data class FamilyInvitation(val id: String, val name: String, val role: FamilyMemberRole, val sent: String)

internal data class FamilyRoster(
    val members: List<FamilyMember>,
    /** The roster is the sign-in provider's, which is the one that sends invitations. */
    val provider: Boolean,
    val invitations: List<FamilyInvitation>,
) {
    val children get() = members.filter { it.role == FamilyMemberRole.Child }

    /** The grown-ups already in the family; with [invitedGrownUps], what the seat notices count. */
    val grownUps get() = members.count { it.role != FamilyMemberRole.Child }
    val invitedGrownUps get() = invitations.count { it.role != FamilyMemberRole.Child }
}

internal fun PageSession.familyAgeBandName(band: String): String = famHome("shell.supervision.ageBands.$band")

internal fun PageSession.familyAgeLine(member: FamilyMember): String =
    if (member.ageBand.isEmpty()) famHouse("parents.people.ageUnknown")
    else famHouse("parents.people.age", "band" to familyAgeBandName(member.ageBand))

/** A helper as a child's parent reads it: the child's own assistant is the family's Nessie. */
internal fun PageSession.familyChildAgentName(agent: JSONObject): String =
    if (agent.optBoolean("personalAssistant")) fam("chat.nessie") else agent.text("name")

internal fun familyPersonPath(userId: String): String = "/api/v1/identity/people/${segment(userId)}"

internal fun PageSession.familyInvitationsPath(): String =
    "/api/v1/identity/team/invitations?team=${segment(route.team)}"

/** Everyone in the family. Supervision is the server's answer for each of them, never kept. */
internal suspend fun PageSession.familyRoster(invitations: Boolean): FamilyRoster {
    val read = projObj("/api/v1/identity/people?team=${segment(route.team)}&status=ACTIVE&limit=100")
    val assignees = familyOptional { projRows("/api/v1/tasks/assignees") }.orEmpty()
    val colours = FamilyColour.ofRoster(read.rows("items"), assignees)
    val members = read.rows("items").map { row ->
        val userId = row.text("userId")
        val subject = row.text("uoaSub")
        val role = row.text("teamRole").ifEmpty { row.text("orgRole") }
        val mark = if (userId.isEmpty()) null else familyMark(userId)
        val email = row.text("email")
        FamilyMember(
            id = subject.ifEmpty { userId.ifEmpty { email } }, userId = userId, subject = subject,
            name = famHouseName(row.text("displayName")), email = email,
            role = when {
                role in familyParentRoles -> FamilyMemberRole.Parent
                mark?.optBoolean("supervised") == true -> FamilyMemberRole.Child
                else -> FamilyMemberRole.GrownUp
            },
            ageBand = mark?.text("ageBand").orEmpty(), isSelf = userId.isNotEmpty() && userId == route.user,
            colour = colours[FamilyColour.rosterKey(row)].orEmpty(),
        )
    }
    val provider = read.text("source") == "provider"
    return FamilyRoster(members, provider, if (invitations && provider) familyInvitations() else emptyList())
}

/** Null when the server says they are no member of this team, so there is no mark to have. */
private suspend fun PageSession.familyMark(userId: String): JSONObject? = try {
    projObj("${familyPersonPath(userId)}/supervision")
} catch (failure: PageFailure) {
    if (failure.code != "HTTP_404") throw failure
    null
}

private suspend fun PageSession.familyInvitations(): List<FamilyInvitation> {
    val found = mutableListOf<FamilyInvitation>()
    var cursor = ""
    do {
        var path = familyInvitationsPath() + "&limit=100"
        if (cursor.isNotEmpty()) path += "&cursor=" + segment(cursor)
        val answer = page(path)
        found += answer.obj("data").rows("items")
            .filter { it.text("status").ifEmpty { "pending" } == "pending" }
            .map {
                val role = when {
                    !it.isNull("supervision") -> FamilyMemberRole.Child
                    it.text("teamRole") in familyParentRoles -> FamilyMemberRole.Parent
                    else -> FamilyMemberRole.GrownUp
                }
                FamilyInvitation(
                    it.text("inviteId"), it.text("name").ifEmpty { it.text("email") }, role, it.text("lastSentAt"),
                )
            }
        cursor = answer.obj("meta").text("nextCursor")
    } while (cursor.isNotEmpty() && active())
    return found
}

/** A member's photo where they have one, else their initials. */
@Composable
internal fun familyMemberPicture(session: PageSession, member: FamilyMember): NessieRowLeading {
    val pictures = remember(session) { TranscriptPictures(session) }
    val identity = JSONObject().put("id", member.userId).put("uoaSub", member.subject)
    val held = rememberPersonPicture(pictures, personPicturePaths(identity, member.userId))
    return NessieRowLeading.Avatar(member.name, image = menuPicture(held))
}

/** "14:05" today, else "24 Dec". */
internal fun PageSession.familyShortWhen(at: Date): String =
    if (FamilyDay.startOfDay(at) == FamilyDay.startOfDay(Date())) FamilyDay.time(at, copy.locale)
    else FamilyDay.dayAndMonth(at, copy.locale)
