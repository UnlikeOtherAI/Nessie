package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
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
    val read = readPage(route.channelApi, actions.version) { session.get(route.channelApi) }
    val detail = read.value ?: JSONObject()
    val canManage = detail.optBoolean("canManage", channel.optBoolean("viewerCanManage"))
    val muted = detail.optBoolean("muted", channel.optBoolean("muted"))
    val archived = channel.text("archivedAt").isNotEmpty()
    val room = channel.text("type") != "dm"
    val startSection = if (route.addPeople || session.uri.pathSegments.contains("members")) "People"
    else session.uri.getQueryParameter("section")?.let {
        mapOf("people" to "People", "agents" to "Agents", "decision-policy" to "conversation.decisionPolicy",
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
        actions.submit(field, copy("Try again")) {
            session.exchange(route.channelApi, "PATCH", JSONObject().put(field, value))
            actions.refresh()
        }
    }
    listOf("General", "People", "Agents", "conversation.decisionPolicy", "conversation.reminders", "Webhooks").filter {
        when (it) {
            "conversation.decisionPolicy" -> room
            "conversation.reminders" -> route.thread.isNotEmpty()
            "Webhooks" -> room && canManage
            else -> true
        }
    }.forEach { tab ->
        NessieListRow(copy(tab), isSelected = section == tab, onClick = { section = tab })
    }
    when (section) {
        "People" -> ConversationPeople(session, route, canManage, actions)
        "Agents" -> ConversationAgents(session, route, channel, agents, canManage, actions)
        "conversation.reminders" -> ConversationReminders(session, route)
        "Webhooks" -> if (canManage) ConversationWebhooks(session, route)
        "conversation.decisionPolicy" -> ConversationPolicy(session, channel, canManage, actions, patch)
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
                if (channel.optBoolean("viewerIsMember", true)) {
                    NessieListRow(copy(if (muted) "Unmute" else "Mute"), onClick = {
                        actions.submit("mute", copy("Try again")) {
                            session.exchange("${route.channelApi}/notifications", "PATCH", JSONObject().put("muted", !muted))
                            actions.refresh()
                        }
                    })
                } else NessieListRow(copy("conversation.joinChannel"), onClick = {
                    actions.submit("join", copy("Try again")) {
                        session.post("${route.channelApi}/join", JSONObject())
                        actions.refresh()
                    }
                })
                if (room && canManage) {
                    NessieListRow(copy("conversation.privateChannel"), isSelected = channel.text("visibility") == "protected", onClick = {
                        patch("visibility", if (channel.text("visibility") == "protected") "public" else "protected")
                    })
                    NessieListRow(copy("conversation.onlyAdminsCanPost"), isSelected = channel.optBoolean("adminOnlyPosting"),
                        onClick = { patch("adminOnlyPosting", !channel.optBoolean("adminOnlyPosting")) })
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
    NessieSheet(copy("conversation.editChannel"), editing, { editing = false },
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
    NessieConfirm(delete, copy("Delete channel"), copy("Delete"), copy("Cancel"), onConfirm = {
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
        NessieListRow(person.conversationLabel().ifEmpty { copy("Member") }, subtitle = member.text("role"),
            onClick = if (manage && id.isNotEmpty() && id != session.route.user) ({ removing = id }) else null)
    }
    NessieSheet(copy("Add people"), adding && manage, { adding = false }) {
        NessieSearchField(query, { query = it })
        ConversationReadStatus(session, users, actions)
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        users.value.orEmpty().filter { it.id !in memberIds && it.conversationLabel().contains(query, true) }.forEach { user ->
            NessieListRow(user.conversationLabel(), onClick = {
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

@Composable
private fun ConversationPolicy(
    session: PageSession,
    channel: JSONObject,
    manage: Boolean,
    actions: PageActions,
    patch: (String, Any) -> Unit,
) {
    val copy = session.copy
    val stored = channel.obj("decisionPolicy")
    var instructions by remember(stored.toString()) { mutableStateOf(stored.text("instructions")) }
    var threshold by remember(stored.toString()) {
        mutableStateOf((stored.optDouble("minimumProbability", 0.7) * 100).toInt().toString())
    }
    var enabled by remember(stored.toString()) { mutableStateOf(stored.optBoolean("enabled")) }
    NessieListRow(copy("conversation.decisionPolicy"), isSelected = enabled, onClick = if (manage) ({ enabled = !enabled }) else null)
    NessieFormField(copy("conversation.instructions")) {
        if (manage) NessieTextField(instructions, { instructions = it }, copy("conversation.instructions")) else NessieText(instructions)
    }
    NessieFormField(copy("conversation.minimumProbability")) {
        if (manage) NessieTextField(threshold, { threshold = it }, copy("conversation.minimumProbability")) else NessieText(threshold)
    }
    stored.rows("reactions").forEach { NessieListRow(it.text("emoji"), subtitle = it.text("description")) }
    stored.rows("questions").forEach { question ->
        NessieListRow(question.text("instructions"), subtitle = question.rows("options").joinToString { it.text("description") })
    }
    val percent = threshold.toIntOrNull()?.takeIf { it in 0..100 }
    if (manage && percent != null) NessieButton(copy("Save"), {
        val next = JSONObject().put("version", 1).put("enabled", enabled).put("instructions", instructions.trim())
            .put("minimumProbability", percent / 100.0)
            .put("reactions", stored.optJSONArray("reactions") ?: JSONArray())
            .put("questions", stored.optJSONArray("questions") ?: JSONArray())
        patch("decisionPolicy", next)
    }, enabled = actions.busy == null, variant = NessieButtonVariant.Primary)
}

