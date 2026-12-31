package works.nessie.chat

import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import org.json.JSONObject
import works.nessie.ui.*

/**
 * Who is in the conversation, and adding and removing them. A guest of the team
 * may only join rooms of a project they already belong to, so no other room
 * offers one (docs/standards/project-guests.md).
 */
@Composable
internal fun ConversationPeople(
    session: PageSession,
    route: ConversationRoute,
    channel: JSONObject,
    manage: Boolean,
    search: String,
    actions: PageActions,
    agentMatch: Boolean,
) {
    val copy = session.copy
    val path = "${route.channelApi}/members"
    val roster = readPageWithPolicy(path, actions.version, clearOnAccessLoss = true) {
        session.page(path).rows("data")
    }
    var adding by remember(path) { mutableStateOf(route.addPeople) }
    var removing by remember(path, manage, roster.rosterReady) { mutableStateOf("") }
    var query by remember(path) { mutableStateOf("") }
    // The directory carries the email a member row does not.
    val users = readPageWithPolicy(path, actions.version, clearOnAccessLoss = true) {
        session.page("/api/v1/identity/users").rows("data")
    }
    val project = channel.text("projectId").takeIf { channel.text("scope") == "project" && it.isNotEmpty() }
    val checkGuests = adding && manage && project != null && users.rosterReady && roster.rosterReady &&
        users.value.orEmpty().any { it.optBoolean("guest") && it.text("deactivatedAt").isEmpty() }
    val projectMembers = readPageWithPolicy(checkGuests to project, actions.version, clearOnAccessLoss = true) {
        if (!checkGuests || project == null) emptyList() else {
            session.page("/api/v1/tasks/projects/${segment(project)}/members").rows("data").map { it.text("userId") }
        }
    }
    val directory = users.value.orEmpty().associateBy { it.id }
    val members = roster.value.orEmpty().map { member ->
        val person = member.optJSONObject("user") ?: member
        val id = member.text("userId").ifEmpty { member.obj("user").id }
        RosterPerson(
            id = id,
            name = person.conversationLabel().ifEmpty { copy("Member") },
            email = person.text("email").ifEmpty { directory[id]?.text("email").orEmpty() },
            guest = person.optBoolean("guest") || directory[id]?.optBoolean("guest") == true,
            role = when (member.text("role")) {
                "owner" -> copy("room.role.owner")
                "admin" -> copy("room.role.admin")
                "viewer" -> copy("room.role.viewer")
                else -> null
            },
        )
    }
    ConversationReadStatus(session, roster, actions)
    val shown = members.filter { it.matches(search) }
    if (shown.isNotEmpty() || search.isBlank()) NessieText(copy("People"), role = NessieTextRole.LabelStrong)
    shown.forEach { person ->
        val own = person.id == session.route.user
        Row(verticalAlignment = Alignment.CenterVertically) {
            NessieListRow(
                if (own) "${person.name} ${copy("(you)")}" else person.name,
                modifier = Modifier.weight(1f),
                subtitle = person.email.ifEmpty { null },
                meta = if (person.guest) copy("guest") else person.role,
            )
            if (manage && roster.rosterReady && person.id.isNotEmpty() && !own) {
                NessieLink(copy("Remove"), { removing = person.id }, destructive = true)
            }
        }
    }
    if (manage && search.isBlank()) NessieButton(copy("Add people"), { adding = true }, size = NessieButtonSize.Compact)
    if (roster.rosterReady && shown.isEmpty() && search.isNotBlank() && !agentMatch) {
        NessieEmptyState(copy("Nobody here matches that search."))
    }
    NessieSheet(copy("Add people"), adding && manage, { adding = false }) {
        NessieSearchField(query, { query = it }, placeholder = copy("Search people"))
        NessieText(copy("details.alreadyHere"), role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
        // The sheet covers the parent error and Retry. A missing roster never means an empty room.
        val pending = if (!roster.rosterReady) roster else users
        if (!pending.rosterReady) {
            PeopleReadStatus(session, pending, actions)
            return@NessieSheet
        }
        if (checkGuests && !projectMembers.rosterReady) PeopleReadStatus(session, projectMembers, actions)
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        val present = members.map { it.id }.toSet()
        val guests = if (checkGuests && projectMembers.rosterReady) {
            projectMembers.value.orEmpty().toSet()
        } else emptySet()
        val available = users.value.orEmpty().filter { user ->
            user.id != session.route.user && user.id !in present && user.text("deactivatedAt").isEmpty() &&
                (!user.optBoolean("guest") || user.id in guests) &&
                (user.conversationLabel().contains(query.trim(), true) ||
                    user.text("email").contains(query.trim(), true))
        }
        available.forEach { user ->
            NessieListRow(
                user.conversationLabel(),
                subtitle = user.text("email").ifEmpty { null },
                meta = if (user.optBoolean("guest")) copy("guest") else null,
                onClick = {
                    actions.submitRecovering(user.id, { copy.formRefusal(it, "details.addPersonFailed") }) {
                        session.post(path, JSONObject().put("userId", user.id))
                        actions.refresh()
                    }
                },
            )
        }
        if ((!checkGuests || projectMembers.rosterReady) && available.isEmpty()) {
            NessieEmptyState(copy("No people are available to add."))
        }
    }
    val selected = removing.takeIf { id ->
        manage && roster.rosterReady && id != session.route.user && members.any { it.id == id }
    }.orEmpty()
    val name = members.firstOrNull { it.id == selected }?.name.orEmpty()
    NessieConfirm(selected.isNotEmpty(), copy("channel.removeMemberQuestion", name), copy("Remove"), copy("Cancel"),
        onConfirm = {
            removing = ""
            actions.submitRecovering(selected, { copy.formRefusal(it, "details.removePersonFailed") }) {
                session.exchange("$path/${segment(selected)}", "DELETE")
                actions.refresh()
            }
        }, onDismiss = { removing = "" })
}

@Composable
private fun PeopleReadStatus(session: PageSession, read: Read<*>, actions: PageActions) {
    if (read.loading) NessieSpinner(label = session.copy("Loading…"))
    else ConversationReadStatus(session, read, actions)
}

internal val Read<*>.rosterReady: Boolean get() = !loading && !failed && value != null

private data class RosterPerson(
    val id: String,
    val name: String,
    val email: String,
    val guest: Boolean,
    val role: String?,
) {
    fun matches(query: String): Boolean =
        name.contains(query.trim(), true) || email.contains(query.trim(), true)
}
