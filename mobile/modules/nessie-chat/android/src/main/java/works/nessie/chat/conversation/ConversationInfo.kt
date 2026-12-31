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
    recipient: String?,
    conversationPath: String,
    browserAvailable: Boolean,
) {
    val copy = session.copy
    val room = channel.text("type") == "standard" && channel.text("systemChannelType").isEmpty()
    val canManage = room && channel.optBoolean("viewerCanManage")
    val archived = channel.text("archivedAt").isNotEmpty()
    val startSection = if (route.addPeople || session.uri.pathSegments.contains("members")) "People"
    else session.uri.getQueryParameter("section")?.let {
        mapOf("responses" to "conversation.decisionPolicy", "notifications" to "Notifications",
            "automations" to "Automations", "people" to "People", "agents" to "People", "decision-policy" to "conversation.decisionPolicy",
            "webhooks" to "Webhooks")[it]
    } ?: "General"
    var section by remember(route, startSection) { mutableStateOf(startSection) }
    var editing by remember(route) { mutableStateOf(false) }
    var delete by remember(route) { mutableStateOf(false) }
    var archive by remember(route) { mutableStateOf(false) }
    fun setArchived(value: Boolean) = actions.submit("archive", copy("Try again")) {
        session.post(route.channelApi + if (value) "/archive" else "/unarchive", JSONObject())
        actions.refresh()
    }
    var leave by remember(route) { mutableStateOf(false) }
    val patch = { field: String, value: Any ->
        actions.submitRecovering(field, { failure ->
            val policy = (failure as? PageFailure)?.takeIf { it.detail?.text("code") == "CHANNEL_ANNOUNCEMENT_POLICY" }
            val message = when (policy?.details?.text("reason")) {
                "automation_attached" ->
                    "Remove agents, triggers and workflows from this channel before making it read-only."
                "public_required" -> "Mandatory announcements require a public channel."
                "mandatory_enabled" -> "Turn off mandatory announcements before making this channel protected."
                "confirmation_required" ->
                    "This channel must stay public while it contains announcements that require confirmation."
                // Earlier servers returned just the policy code. Preserve the field-specific guidance there.
                null, "" -> when (field.takeIf { policy != null }) {
                    "adminOnlyPosting" ->
                        "Remove agents, triggers and workflows from this channel before making it read-only."
                    "mandatoryAnnouncements" -> "Mandatory announcements require a public channel."
                    "visibility" ->
                        "Disable mandatory announcements and resolve announcements awaiting confirmation before protecting this channel."
                    else -> null
                }
                else -> null
            }
            message?.let { copy(it) } ?: copy.formRefusal(failure, "details.saveFailed")
        }) {
            session.exchange(route.channelApi, "PATCH", JSONObject().put(field, value))
            actions.refresh()
        }
    }
    val sections = listOf(
        "General", "People", "Notifications", "conversation.decisionPolicy",
        "Automations", "conversation.reminders", "Webhooks",
    ).filter {
        when (it) {
            "Automations", "conversation.decisionPolicy" -> room
            "conversation.reminders" -> route.thread.isNotEmpty()
            "Webhooks" -> room && canManage
            else -> true
        }
    }
    // Keep the confirmed choice through section changes and a failed refresh of this room.
    val storedMute = channel.optBoolean("muted")
    var muted by remember(route.channel, storedMute) { mutableStateOf(storedMute) }
    val activeSection = section.takeIf { it in sections } ?: "General"
    NessieChipStrip {
        sections.forEach { tab ->
            NessieChip(copy(if (tab == "People") "channel.members" else tab),
                isSelected = activeSection == tab, onClick = { section = tab })
        }
    }
    when (activeSection) {
        "People" -> {
            var query by remember(route.channel) { mutableStateOf("") }
            NessieSearchField(query, { query = it }, placeholder = copy("channel.searchMembers"))
            val agentsFirst = session.uri.getQueryParameter("section") == "agents" && !route.addPeople
            if (agentsFirst) ConversationAgents(session, route, channel, agents, actions, query)
            val agentMatch = agents.any { it.conversationServes(route.channel) && it.matchesAgentSearch(query.trim()) }
                || channel.matchesAssistantSearch(copy, query.trim())
            ConversationPeople(session, route, channel, canManage, query, actions, agentMatch)
            if (!agentsFirst) ConversationAgents(session, route, channel, agents, actions, query)
        }
        "Automations" -> ConversationAutomations(session, route, actions)
        "Notifications" -> ConversationNotifications(session, route, channel, actions, muted) { muted = it }
        "conversation.reminders" -> ConversationReminders(session, route)
        "Webhooks" -> if (canManage) ConversationWebhooks(session, route, archived)
        "conversation.decisionPolicy" -> ConversationPolicy(session, channel, agents.filter { it.conversationServes(route.channel) }, canManage, actions, patch)
        else -> {
            val agentCount = agents.count { it.conversationServes(route.channel) }
            ConversationKindLine(session, route, channel, agentCount, actions)
            NessieSection(title = copy("In this conversation")) {
                NessieListRow(copy("Files"), onClick = { session.open("$conversationPath?tab=files") })
                NessieListRow(copy("channel.members"), onClick = { section = "People" })
                if (channel.text("type") != "dm" && agentCount > 0) {
                    NessieListRow(copy("Conversations"), onClick = { session.open("$conversationPath/tools/conversations") })
                }
                if (browserAvailable) {
                    NessieListRow(copy("Browser"), onClick = { session.open("$conversationPath/tools/browser") })
                }
            }
            NessieSection {
                val label = conversationHeading(null, channel.conversationLabel(), channel.text("slug"), recipient)
                NessieListRow(copy("Name"), subtitle = label,
                    onClick = if (!canManage) null else ({ editing = true }))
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
                if (room) {
                    val protected = channel.text("visibility") == "protected"
                    val says = copy(if (protected) "details.protectedDescription" else "details.publicDescription")
                    val then = copy(if (protected) "details.publicConsequence" else "details.protectedConsequence")
                    NessieListRow(
                        copy("conversation.privateChannel"),
                        subtitle = if (canManage) "$says $then" else says,
                        subtitleLines = 6,
                        isSelected = protected,
                        onClick = if (!canManage) null else ({
                            patch("visibility", if (protected) "public" else "protected")
                        }),
                    )
                }
                if (room && canManage) {
                    NessieListRow(copy(if (archived) "Unarchive" else "Archive"), onClick = {
                        if (archived) setArchived(false) else archive = true
                    })
                    NessieListRow(copy("Delete channel"), destructive = true, onClick = { delete = true })
                }
                // A dashboard's conversation takes its audience from the dashboard: nothing to leave.
                if (room && channel.optBoolean("viewerIsMember") && channel.text("dashboardId").isEmpty()) {
                    NessieListRow(copy("Leave channel"), destructive = true, onClick = { leave = true })
                }
            }
        }
    }
    if (room && activeSection == "General") {
        ConversationAnnouncements(session, channel, actions, patch)
    }
    ConversationRoomSheet(session, route, channel, editing && canManage, actions) { editing = false }
    NessieConfirm(archive && canManage && !archived, copy("Archive channel?"), copy("Archive"), copy("Cancel"),
        message = copy("#%@ will be hidden from the channel list. You can unarchive it later.",
            channel.conversationLabel()),
        onConfirm = { setArchived(true) }, onDismiss = { archive = false })
    NessieConfirm(delete && canManage, copy("Delete channel?"), copy("Delete channel"), copy("Cancel"),
        message = copy("#%@ and its conversations disappear for everyone in it. Nothing here can bring it back.",
            channel.conversationLabel()), onConfirm = {
        actions.submit("delete", copy("Try again")) {
            session.exchange(route.channelApi, "DELETE")
            session.open("/channels")
        }
    }, onDismiss = { delete = false })
    NessieConfirm(leave, copy("Leave channel"), copy("conversation.leave"), copy("Cancel"),
        message = copy("You will stop receiving messages from this channel. To rejoin a protected channel, request access."),
        onConfirm = {
        actions.submit("leave", copy("Try again")) {
            session.exchange("${route.channelApi}/members/${segment(session.route.user)}", "DELETE")
            session.open("/channels")
        }
    }, onDismiss = { leave = false })
}
