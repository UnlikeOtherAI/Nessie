package works.nessie.chat

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun CreationPage(session: PageSession) {
    when (session.uri.path) {
        "/channels/new" -> NewMessage(session)
        "/compose/ticket" -> NewTicket(session)
        "/compose/website" -> NewWebsite(session)
        else -> ProjectOrChannel(session, session.uri.path == "/compose/channel")
    }
}

/** The Create menu's website: the Documents sheet, and the page goes in the person's own documents, as on the web. */
@Composable
private fun NewWebsite(session: PageSession) {
    // The page is there but the designer could not be asked. It is said before the page opens, as on the web.
    var unasked by rememberSaveable { mutableStateOf<String?>(null) }
    fun show(pageId: String) = session.open("/knowledge-base/pages/" + segment(pageId))
    val page = unasked
    if (page == null) {
        DocsDesignCreate(
            session, DocsDesignKind.Website, { DocsDesignPlace.own(session) }, close = { session.emit("close") },
        ) { made ->
            unasked = made.pageId.takeUnless { made.asked }
            if (made.asked) show(made.pageId)
        }
    } else {
        NessieSheet(session.docs("design.website.title"), isPresented = true, onClose = { show(page) }) {
            NessiePageMargin { NessieNotice(session.docs("design.notAsked"), tone = NessieTone.Warning) }
        }
    }
}

internal fun channelInput(value: String): String = value.lowercase()
    .filter { it in 'a'..'z' || it in '0'..'9' || it == '-' || it.isWhitespace() }
    .replace(Regex("[\\s-]+"), "-").trimStart('-')

/** What the chosen visibility means for people outside the project or the channel. */
private fun visibilityHelp(channel: Boolean, everyone: Boolean): String = when {
    channel && everyone -> "Anyone in the team can find this channel, read it and join."
    channel -> "Shown with a lock. People outside it see only its name and can request access."
    everyone -> "Anyone in this team can find this project and open it."
    else -> "Shown with a lock. People outside it see only its name and members; a member can add them."
}

@Composable
private fun ProjectOrChannel(session: PageSession, channel: Boolean) {
    val t = session.copy
    val actions = rememberActions()
    val busy = actions.busy != null
    val failure = t("Could not complete this action. Check the details and try again.")
    var name by rememberSaveable { mutableStateOf("") }
    var project by rememberSaveable { mutableStateOf(session.uri.getQueryParameter("projectId").orEmpty()) }
    var visibility by rememberSaveable { mutableStateOf("public") }
    val access = readPage(session.route.owner, actions.version) {
        coroutineScope {
            val me = async { session.get("/api/auth/me") }
            val projects = if (channel) session.page("/api/v1/tasks/projects").rows("data") else emptyList()
            val context = me.await().obj("context")
            check(context.text("teamId") == session.route.team)
            (context.text("standing") == "guest") to projects
        }
    }
    val guest = access.value?.first
    val projects = access.value?.second.orEmpty()
    val selected = if (guest == true && project.isEmpty()) projects.firstOrNull()?.id.orEmpty() else project
    val title = t(if (channel) "New channel" else "New project")
    val label = if (channel) channelInput(name).trimEnd('-') else name.trim()
    val valid = !access.failed && !access.loading && when {
        !channel || selected.isEmpty() -> guest == false
        else -> projects.any { it.id == selected }
    }
    NessieSheet(title, true, { session.emit("close") },
        confirm = NessieSheetAction(t("Create"), enabled = !busy && label.isNotBlank() && valid, isLoading = busy || access.loading) {
            actions.submitRecovering("create", {
                if ((it as? PageFailure)?.code == "CHANNEL_SLUG_CONFLICT") t("A channel with that name already exists.")
                else t(if (channel) "Unable to create channel." else "Unable to create the project.")
            }) {
                val body = JSONObject().put("teamId", session.route.team).put("visibility", visibility)
                    .put(if (channel) "label" else "name", label)
                if (channel) {
                    if (selected.isEmpty()) body.put("scope", "standalone") else body.put("projectId", selected)
                }
                val result = session.post(if (channel) "/api/v1/messaging/channels" else "/api/v1/tasks/projects", body)
                check(result.id.isNotBlank())
                session.open((if (channel) "/channels/" else "/projects/") + segment(result.id))
            }
        }) {
        val field = t("Name")
        NessieFormField(field, isRequired = true, help = if (!channel) null
            else t("Lowercase letters, numbers and hyphens. Spaces become hyphens.")) {
            NessieTextField(name, { name = if (channel) channelInput(it) else it }, field,
                Modifier.semantics { contentDescription = field }, enabled = !busy)
        }
        if (access.failed) NessieErrorState(failure, onRetry = actions::refresh)
        if (channel) {
            NessieFormField(t("Project")) {
                val options = buildList {
                    if (guest == false) add(NessieOption("", t("Shared Channels")))
                    projects.forEach { add(NessieOption(it.id, it.directoryName)) }
                }
                NessieSelect(t("Project"), selected, { project = it }, options, enabled = !busy && options.isNotEmpty())
            }
        }
        NessieSegmentedControl(t("Visibility"), visibility, { if (!busy) visibility = it },
            listOf(NessieOption("public", t("Public")), NessieOption("protected", t("Protected"))))
        PageNote(t(visibilityHelp(channel, visibility == "public")))
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    }
}

private data class Recipient(val id: String, val title: String, val detail: String, val agent: Boolean,
                             val exclusive: Boolean, val record: JSONObject) {
    val recipient get() = NewMessageRecipient(id, agent, title)
}

private suspend fun PageSession.recipients() = coroutineScope {
    val me = async { get("/api/auth/me").obj("user") }
    val people = async { page("/api/v1/identity/users").rows("data") }
    val agents = async { page("/api/v1/agents?scope=all").rows("data") }
    val roles = me.await().optJSONArray("roleIds") ?: JSONArray()
    val admin = (0 until roles.length()).any { roles.optString(it) in setOf("owner", "admin") }
    people.await().filter { it.isNull("deactivatedAt") }.sortedBy { it.id != route.user }.map {
        Recipient(it.id, it.directoryName, it.text("email"), false, false, it)
    } + agents.await().filter {
        it.optBoolean("dmAddressable") || it.optBoolean("memberConversations") ||
            (admin && !it.optBoolean("systemManaged"))
    }.map {
        Recipient(it.id, it.directoryName, it.text("role"), true, it.text("agentKind") == "personal_assistant" ||
            it.optBoolean("systemManaged") || it.text("visibility") == "private", it)
    }
}

private suspend fun PageSession.startConversation(address: NewMessageAddress): JSONObject {
    val room = post("/api/v1/messaging/channels/conversations", address.body())
    check(room.id.isNotEmpty())
    return room
}

@Composable
private fun NewMessage(session: PageSession) {
    val t = session.copy
    var query by rememberSaveable { mutableStateOf("") }
    val actions = rememberActions()
    val contacts = readPageWithPolicy(session.route.owner, actions.version, clearOnAccessLoss = true) {
        session.recipients()
    }
    val draftRoute = ConversationRoute("new", "", "", "", false)
    val draft = rememberConversationDraft(session, draftRoute)
    val address = draft.address
    val available = if (contacts.rosterReady) contacts.value.orEmpty() else emptyList()
    val chosen = available.filter { it.recipient.key in address.keys }
    val ready = chosen.isNotEmpty() && chosen.size == address.entries.size
    val failure = t("Could not start a conversation. Please try again.")
    val search = available.filter {
        it.title.contains(query.trim(), true) || it.detail.contains(query.trim(), true)
    }
    val busy = actions.busy != null || draft.sending || draft.attempt != null
    fun changeAddress(next: NewMessageAddress) {
        if (busy || actions.busy != null) return
        draft.changeAddress(next)
        if (actions.tried == "send" || actions.tried == "open") actions.clearError()
    }
    val state = remember { ConversationTranscriptState() }
    NessieScreen(scrolls = false, spacing = NessieSpace.s8, topBar = {
        PageTopBar(t("New message"), leading = NessieBarLeading.Close { session.emit("back") },
            actions = listOf(NessieBarAction(NessieIconName.ArrowRight, t("Open conversation"),
                enabled = !busy && ready) {
                actions.submit("open", failure) {
                    session.open("/channels/" + segment(session.startConversation(address).id))
                }
            }))
    }, bottomBar = {
        if (ready || draft.attempt != null) ConversationComposer(session, draftRoute, JSONObject(),
            null, false, chosen.filter { it.agent }.map { it.record }, draft, state, family = false,
            actions = actions,
            recipients = chosen.filterNot { it.agent }.map { it.record },
            resolveNew = {
                val room = session.startConversation(address)
                val singleAgent = chosen.singleOrNull()?.takeIf { it.agent }
                val thread = singleAgent?.let { conversationCreateThread(session, room.id, it.id) }
                    ?: room.text("defaultThreadId")
                check(thread.isNotBlank())
                room.id to thread
            })
    }) {
        if (address.entries.isNotEmpty()) NessieChipStrip {
            address.entries.forEach { item ->
                val remove: (() -> Unit)? = if (busy) null else ({
                    changeAddress(address.toggle(item, exclusive = false))
                })
                val title = chosen.firstOrNull { it.recipient.key == item.key }?.title ?: item.title
                NessieChip(title, isSelected = true, onClick = remove, onRemove = remove)
            }
        }
        NessieSearchField(query, { query = it }, Modifier.padding(horizontal = NessieSpace.s16))
        if (contacts.initialLoading) NessieSpinner(label = t("Loading…"))
        if (contacts.failed) NessieErrorState(failure, onRetry = actions::refresh)
        if (contacts.rosterReady && search.isEmpty()) PageNote(t("No matching people or agents."))
        if (contacts.rosterReady && chosen.size != address.entries.size && !busy) {
            NessieErrorState(t("Conversation unavailable"), layout = NessieStateLayout.Inline)
        }
        if (chosen.any { it.exclusive }) PageNote(t("Private and system assistants use dedicated 1:1 conversations."))
        LazyColumn(Modifier.fillMaxSize()) {
            for (agent in listOf(false, true)) {
                val matches = search.filter { it.agent == agent }
                if (matches.isEmpty()) continue
                item { NessieSectionHeader(t(if (agent) "Agents" else "People")) }
                items(matches, key = { it.agent.toString() + it.id }) { person ->
                    val picked = person.recipient.key in address.keys
                    val own = !person.agent && person.id == session.route.user
                    NessieListRow(if (own) "${person.title} (${t("you")})" else person.title,
                        subtitle = person.detail.ifEmpty { null },
                        meta = when {
                            person.record.optBoolean("guest") -> t("guest")
                            !person.agent -> null
                            person.record.text("visibility") == "private" -> t("Private")
                            !person.record.optBoolean("systemManaged") -> t("Shared")
                            else -> null
                        },
                        leading = NessieRowLeading.Avatar(person.title, icon = if (agent) NessieIconName.Bot else null),
                        isSelected = picked, accessory = if (picked) NessieRowAccessory.Check else null,
                        onClick = if (busy) null else ({
                            if (actions.busy == null) {
                                val exclusive = person.exclusive || chosen.any { it.exclusive }
                                changeAddress(address.toggle(person.recipient, exclusive))
                            }
                        }))
                }
            }
        }
    }
}
