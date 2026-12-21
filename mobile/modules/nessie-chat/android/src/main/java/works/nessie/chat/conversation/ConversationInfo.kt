package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun ConversationInfo(
    session: PageSession,
    route: ConversationRoute,
    channel: JSONObject,
    agents: List<JSONObject>,
    actions: PageActions,
) {
    val copy = session.copy
    val room = channel.text("type") == "standard" && channel.text("systemChannelType").isEmpty()
    val canManage = room && channel.optBoolean("viewerCanManage")
    val archived = channel.text("archivedAt").isNotEmpty()
    val startSection = if (route.addPeople || session.uri.pathSegments.contains("members")) "People"
    else session.uri.getQueryParameter("section")?.let {
        mapOf("responses" to "conversation.decisionPolicy", "notifications" to "Notifications",
            "automations" to "Automations", "people" to "People", "agents" to "Agents", "decision-policy" to "conversation.decisionPolicy",
            "webhooks" to "Webhooks")[it]
    } ?: "General"
    var section by remember(route, startSection) { mutableStateOf(startSection) }
    var editing by remember(route) { mutableStateOf(false) }
    var name by remember(route) { mutableStateOf("") }
    var topic by remember(route) { mutableStateOf("") }
    var description by remember(route) { mutableStateOf("") }
    var delete by remember(route) { mutableStateOf(false) }
    var leave by remember(route) { mutableStateOf(false) }
    val patch = { field: String, value: Any ->
        actions.submitRecovering(field, { failure ->
            val announcementPolicy = (failure as? PageFailure)?.detail?.text("code") == "CHANNEL_ANNOUNCEMENT_POLICY"
            val message = if (announcementPolicy) when (field) {
                "adminOnlyPosting" -> "Remove agents, triggers and workflows from this channel before making it read-only."
                "mandatoryAnnouncements" -> "Mandatory announcements require a public channel."
                "visibility" -> "Disable mandatory announcements and resolve announcements awaiting confirmation before protecting this channel."
                else -> "Try again"
            } else "Try again"
            copy(message)
        }) {
            session.exchange(route.channelApi, "PATCH", JSONObject().put(field, value))
            actions.refresh()
        }
    }
    val sections = listOf(
        "General", "People", "Agents", "Notifications", "conversation.decisionPolicy",
        "Automations", "conversation.reminders", "Webhooks",
    ).filter {
        when (it) {
            "Agents", "Automations", "conversation.decisionPolicy" -> room
            "conversation.reminders" -> route.thread.isNotEmpty()
            "Webhooks" -> room && canManage
            else -> true
        }
    }
    val activeSection = section.takeIf { it in sections } ?: "General"
    sections.forEach { tab ->
        NessieListRow(copy(tab), isSelected = activeSection == tab, onClick = { section = tab })
    }
    when (activeSection) {
        "People" -> {
            ConversationPeople(session, route, canManage, actions)
            if (channel.text("type") == "dm" && agents.count { it.conversationServes(route.channel) } == 1) {
                ConversationAssistantPresences(session, route, channel, actions)
            }
        }
        "Automations" -> ConversationAutomations(session, route, actions)
        "Agents" -> ConversationAgents(session, route, channel, agents, actions)
        "Notifications" -> ConversationNotifications(session, route, channel, actions)
        "conversation.reminders" -> ConversationReminders(session, route)
        "Webhooks" -> if (canManage) ConversationWebhooks(session, route, archived)
        "conversation.decisionPolicy" -> ConversationPolicy(session, channel, agents.filter { it.conversationServes(route.channel) }, canManage, actions, patch)
        else -> {
            NessieSection {
                NessieListRow(copy("Name"), subtitle = channel.conversationLabel(), onClick = if (!canManage) null else {
                    {
                        name = channel.conversationLabel()
                        topic = channel.text("topic")
                        description = channel.text("description")
                        editing = true
                    }
                })
                if (channel.text("topic").isNotEmpty()) NessieListRow(copy("Topic"), subtitle = channel.text("topic"))
                if (channel.text("description").isNotEmpty()) {
                    NessieListRow(copy("Description"), subtitle = channel.text("description"), subtitleLines = 8)
                }
                if (room && !channel.optBoolean("viewerIsMember") && !archived) {
                    NessieListRow(copy("conversation.joinChannel"), onClick = {
                        actions.submit("join", copy("Try again")) {
                            session.post("${route.channelApi}/join", JSONObject())
                            actions.refresh()
                        }
                    })
                }
                if (room && canManage) {
                    NessieListRow(copy("conversation.privateChannel"), isSelected = channel.text("visibility") == "protected", onClick = {
                        patch("visibility", if (channel.text("visibility") == "protected") "public" else "protected")
                    })
                    NessieListRow(copy(if (archived) "Unarchive" else "Archive"), onClick = {
                        actions.submit("archive", copy("Try again")) {
                            session.post(route.channelApi + if (archived) "/unarchive" else "/archive", JSONObject())
                            actions.refresh()
                        }
                    })
                    NessieListRow(copy("Delete channel"), destructive = true, onClick = { delete = true })
                }
                if (room && channel.optBoolean("viewerIsMember")) {
                    NessieListRow(copy("Leave channel"), destructive = true, onClick = { leave = true })
                }
            }
        }
    }
    if (room && activeSection == "General") {
        ConversationAnnouncements(session, channel, actions, patch)
    }
    NessieSheet(copy("conversation.editChannel"), editing && canManage, { editing = false },
        confirm = NessieSheetAction(copy("Save"), enabled = name.isNotBlank(), isLoading = actions.busy != null) {
            actions.submit("details", copy("Try again")) {
                session.exchange(route.channelApi, "PATCH", JSONObject().put("label", name.trim())
                    .put("topic", topic.trim()).put("description", description.trim()))
                editing = false
                actions.refresh()
            }
        }) {
        NessieFormField(copy("Name")) { NessieTextField(name, { name = it }, copy("Name")) }
        NessieFormField(copy("Topic")) { NessieTextField(topic, { topic = it }, copy("Topic")) }
        NessieFormField(copy("Description")) { NessieTextField(description, { description = it }, copy("Description")) }
    }
    NessieConfirm(delete && canManage, copy("Delete channel"), copy("Delete"), copy("Cancel"), onConfirm = {
        actions.submit("delete", copy("Try again")) {
            session.exchange(route.channelApi, "DELETE")
            session.open("/channels")
        }
    }, onDismiss = { delete = false })
    NessieConfirm(leave, copy("Leave channel"), copy("conversation.leave"), copy("Cancel"), onConfirm = {
        actions.submit("leave", copy("Try again")) {
            session.exchange("${route.channelApi}/members/${segment(session.route.user)}", "DELETE")
            session.open("/channels")
        }
    }, onDismiss = { leave = false })
}

@Composable
private fun ConversationPeople(session: PageSession, route: ConversationRoute, manage: Boolean, actions: PageActions) {
    val copy = session.copy
    val path = "${route.channelApi}/members"
    val roster = readPage(path, actions.version) { session.page(path).rows("data") }
    var adding by remember(path) { mutableStateOf(route.addPeople) }
    var removing by remember(path) { mutableStateOf("") }
    var query by remember(path) { mutableStateOf("") }
    val users = readPage(adding, actions.version) {
        if (!adding || !manage) emptyList() else session.page("/api/v1/identity/users").rows("data")
    }
    val memberIds = roster.value.orEmpty().map { it.text("userId").ifEmpty { it.obj("user").id } }
    ConversationReadStatus(session, roster, actions)
    if (manage) NessieButton(copy("Add people"), { adding = true })
    roster.value.orEmpty().forEachIndexed { index, member ->
        val person = member.optJSONObject("user") ?: member
        val id = memberIds[index]
        NessieListRow(person.conversationLabel().ifEmpty { copy("Member") }, subtitle = when (member.text("role")) {
            "owner" -> copy("room.role.owner")
            "admin" -> copy("room.role.admin")
            "viewer" -> copy("room.role.viewer")
            "member" -> copy("Member")
            else -> null
        },
            meta = if (person.optBoolean("guest")) copy("guest") else null,
            onClick = if (manage && id.isNotEmpty() && id != session.route.user) ({ removing = id }) else null)
    }
    NessieSheet(copy("Add people"), adding && manage, { adding = false }) {
        NessieSearchField(query, { query = it })
        ConversationReadStatus(session, users, actions)
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        users.value.orEmpty().filter { it.id !in memberIds && it.conversationLabel().contains(query, true) }.forEach { user ->
            NessieListRow(user.conversationLabel(), meta = if (user.optBoolean("guest")) copy("guest") else null, onClick = {
                actions.submit(user.id, copy("Try again")) {
                    session.post(path, JSONObject().put("userId", user.id))
                    actions.refresh()
                }
            })
        }
    }
    val selected = removing
    NessieConfirm(selected.isNotEmpty(), copy("conversation.removeMember"), copy("Remove"), copy("Cancel"), onConfirm = {
        actions.submit(selected, copy("Try again")) {
            session.exchange("$path/${segment(selected)}", "DELETE")
            actions.refresh()
        }
    }, onDismiss = { removing = "" })
}
