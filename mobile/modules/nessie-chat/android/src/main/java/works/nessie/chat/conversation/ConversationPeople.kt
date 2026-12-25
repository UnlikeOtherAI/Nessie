package works.nessie.chat

import androidx.compose.runtime.*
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
    actions: PageActions,
) {
    val copy = session.copy
    val path = "${route.channelApi}/members"
    val roster = readPage(path, actions.version) { session.page(path).rows("data") }
    var adding by remember(path) { mutableStateOf(route.addPeople) }
    var removing by remember(path) { mutableStateOf("") }
    var query by remember(path) { mutableStateOf("") }
    var search by remember(path) { mutableStateOf("") }
    // The directory carries the email a member row does not.
    val users = readPage(path, actions.version) { session.page("/api/v1/identity/users").rows("data") }
    val project = channel.text("projectId").takeIf { channel.text("scope") == "project" && it.isNotEmpty() }
    val projectMembers = readPage(adding to project, actions.version) {
        if (!adding || !manage || project == null) emptyList() else {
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
    val room = channel.text("type") == "standard" && channel.text("systemChannelType").isEmpty()
    NessieText(
        copy(
            if (room) "Agents are placed under Agents, by an organisation owner or admin."
            else "A direct message stays between the people in it. Start a channel to include more people.",
        ),
        role = NessieTextRole.Footnote,
        color = NessieColorRole.InkMuted,
    )
    if (manage) NessieButton(copy("Add people"), { adding = true })
    NessieSearchField(search, { search = it }, placeholder = copy("Search people"))
    val shown = members.filter { it.matches(search) }
    shown.forEach { person ->
        val own = person.id == session.route.user
        NessieListRow(
            if (own) "${person.name} ${copy("(you)")}" else person.name,
            subtitle = person.email.ifEmpty { null },
            meta = if (person.guest) copy("guest") else person.role,
            onClick = if (manage && person.id.isNotEmpty() && !own) ({ removing = person.id }) else null,
        )
    }
    if (roster.value != null && shown.isEmpty()) NessieEmptyState(copy("Nobody here matches that search."))
    NessieSheet(copy("Add people"), adding && manage, { adding = false }) {
        NessieSearchField(query, { query = it }, placeholder = copy("Search people"))
        NessieText(copy("details.alreadyHere"), role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
        ConversationReadStatus(session, users, actions)
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        val present = members.map { it.id }.toSet()
        val guests = projectMembers.value.orEmpty().toSet()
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
        if (users.value != null && available.isEmpty()) NessieEmptyState(copy("No people are available to add."))
    }
    val selected = removing
    NessieConfirm(selected.isNotEmpty(), copy("conversation.removeMember"), copy("Remove"), copy("Cancel"),
        onConfirm = {
            actions.submitRecovering(selected, { copy.formRefusal(it, "details.removePersonFailed") }) {
                session.exchange("$path/${segment(selected)}", "DELETE")
                actions.refresh()
            }
        }, onDismiss = { removing = "" })
}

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
