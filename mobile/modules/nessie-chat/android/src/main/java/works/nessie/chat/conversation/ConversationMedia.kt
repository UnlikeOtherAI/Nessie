package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import org.json.JSONObject
import works.nessie.ui.*

/** A cursor copied from the web belongs only to the selected list. */
internal fun sharedFilesCursor(channel: String, thread: String, scope: String?, cursor: String?): String =
    if (scope == thread.ifEmpty { channel }) cursor.orEmpty() else ""

@Composable
internal fun ConversationMedia(
    session: PageSession,
    route: ConversationRoute,
    search: Boolean,
    /** The one agent this conversation is with, when there is one. */
    agent: JSONObject? = null,
) {
    val copy = session.copy
    var input by remember(route, search) { mutableStateOf("") }
    val query = input.trim()
    var onlyThisChat by remember(session.route.address) {
        mutableStateOf(session.uri.getQueryParameter("files-view") == "thread")
    }
    val thread = if (!search && route.namedThread && onlyThisChat) route.thread else ""
    var start by remember(session.route.address, search) {
        val uri = session.uri
        mutableStateOf(if (search || uri.getQueryParameter("tab") != "files") "" else sharedFilesCursor(
            route.channel, thread, uri.getQueryParameter("files-scope"), uri.getQueryParameter("files-cursor")))
    }
    val endpoint = route.channelApi + if (search) "/messages/search" else "/files"
    val base = conversationQuery(endpoint, "query" to query, "threadId" to thread)
    val path = conversationQuery(base, "cursor" to start)
    // Changing the term, file scope or grant also cancels pending lookups and paging.
    val actions = key(route, path, LocalGrantRevision.current) { rememberActions() }
    val result = readPageWithPolicy(path, actions.version, clearOnAccessLoss = true) {
        if (search && query.isEmpty()) JSONObject()
        else {
            if (search) delay(250)
            session.page(path)
        }
    }
    var tail by remember(route, path, LocalGrantRevision.current, result.accessLost) {
        mutableStateOf(ConversationTail())
    }
    if (search) NessieSearchField(input, { input = it }, placeholder = copy("Search messages"))
    else {
        if (route.namedThread) {
            NessieSegmentedControl(copy("Files"), onlyThisChat, {
                if (it != onlyThisChat) start = ""
                onlyThisChat = it
            },
                listOf(NessieOption(false, copy("files.allChats")), NessieOption(true, copy("files.thisChat"))))
        } else NessieText(copy("files.scope"), role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
        if (start.isNotEmpty()) NessieLink(copy("files.newest"), onClick = { start = "" })
        if (agent != null) ConversationAgentDocumentsLink(session, agent)
    }
    if (search && query.isEmpty()) return
    // A previous grant's cached first page cannot reappear after a refused Load more.
    ConversationReadStatus(session, if (result.loading) result.copy(value = null) else result, actions)
    if (result.failed || result.loading) return
    val first = result.value ?: return
    if (tail.denies(first)) {
        NessieErrorState(copy("This conversation is no longer available."),
            layout = NessieStateLayout.Inline, onRetry = actions::refresh)
        return
    }
    if (actions.tried != "more") actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    val rows = (first.rows("data") + tail.extra).distinctBy { it.id }
    rows.forEach { row ->
        if (search) NessieListRow(row.text("authorName"), subtitle = row.text("snippet"),
            meta = session.copy.date(row.text("createdAt")), accessory = NessieRowAccessory.Chevron, onClick = {
                actions.submit(row.id, copy("Could not load this message.")) {
                    val target = route.copy(thread = row.text("threadId"))
                    val message = session.get("${target.threadApi}/messages/${segment(row.id)}").obj("message")
                    currentCoroutineContext().ensureActive()
                    session.open(target.messagePath(row.id, message.text("rootMessageId")))
                }
            })
        else key(row.id) {
            val origin = row.obj("source")
            val time = origin.text("sentAt").ifEmpty { row.text("createdAt") }
            ConversationFile(session, row)
            NessieText(listOf(origin.text("threadTitle"), origin.text("authorName"), copy.date(time))
                .filter { it.isNotBlank() }.joinToString(" · "), role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
            NessieLink(copy("Go to message"), onClick = {
                val target = route.copy(thread = row.text("threadId"))
                val message = row.text("messageId")
                actions.submit(row.id, copy("Could not load this message.")) {
                    val source = session.get("${target.threadApi}/messages/${segment(message)}").obj("message")
                    currentCoroutineContext().ensureActive()
                    session.open(target.messagePath(message, source.text("rootMessageId")))
                }
            })
        }
    }
    val cursor = tail.next ?: conversationNext(first)
    if (rows.isEmpty() && cursor.isEmpty()) {
        NessieEmptyState(copy(if (search) "No matching messages" else "No files yet"))
    }
    if (cursor.isNotEmpty()) {
        if (!search && rows.isEmpty()) NessieText(copy("files.emptyPage"))
        val status = when {
            actions.busy == "more" -> NessiePagingState.Loading
            tail.failedCursor == cursor -> NessiePagingState.Failed(copy("files.loadFailure"))
            else -> NessiePagingState.More
        }
        NessieLoadMore(status, {
            actions.submitRecovering("more", { error ->
                tail = tail.afterFailure(error, first, cursor)
                copy("files.loadFailure")
            }) {
                val page = withContext(PageReadMode(forceNetwork = true)) {
                    session.page(conversationQuery(base, "cursor" to cursor))
                }
                tail = tail.append(page)
            }
        })
    }
}

internal fun conversationNext(page: JSONObject?): String {
    val meta = page?.obj("meta") ?: return ""
    return if (meta.optBoolean("hasMore")) meta.text("nextCursor") else ""
}

@Composable
internal fun ConversationFile(session: PageSession, file: JSONObject) {
    val id = segment(file.id)
    if (id.isEmpty()) return
    val actions = rememberActions()
    val copy = session.copy
    val name = file.text("filename").ifEmpty { file.conversationLabel().ifEmpty { copy("Files") } }
    val save = rememberMailFileSaver(session, actions)
    PageAttachment(session, actions, name, "/api/attachments/$id", file.attachmentContentType(), save,
        sizeBytes = file.optLong("sizeBytes", -1))
    // The web offers it on a file of a message that is not already a document's.
    if (file.text("messageId").isNotEmpty() && file.text("knowledgePageId").isEmpty()) {
        ConversationFileSave(session, file.id)
    }
    if (actions.busy != null) NessieSpinner(label = copy("Loading…"))
    actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
}

@Composable
internal fun ConversationReadStatus(session: PageSession, read: Read<*>, actions: PageActions) {
    if (read.loading && read.value == null) NessieSpinner(label = session.copy("Loading…"))
    if (read.failed) NessieErrorState(session.copy("Try again"), onRetry = actions::refresh)
}

@Composable
internal fun ConversationThreads(
    session: PageSession,
    route: ConversationRoute,
    channel: JSONObject,
    agents: List<JSONObject>,
    home: Boolean,
    revision: Int,
    canWrite: Boolean = channel.optBoolean("viewerCanPost", true),
    /** Whether this person's sections include the agents' administration, where exchanges are read. */
    readsExchanges: Boolean = false,
) {
    val actions = rememberActions()
    val copy = session.copy
    val bound = if (home) agents else agents.filter { it.conversationServes(route.channel) }
    var selected by remember(route.channel, bound.firstOrNull()?.id) {
        mutableStateOf(bound.firstOrNull()?.id.orEmpty())
    }
    bound.forEach { agent ->
        if (bound.size > 1) NessieListRow(agent.conversationLabel(), isSelected = selected == agent.id,
            onClick = { selected = agent.id })
    }
    if (selected.isEmpty()) {
        NessieEmptyState(copy("No conversations yet"))
        return
    }
    var input by remember(route.channel, selected) { mutableStateOf("") }
    var query by remember(route.channel, selected) { mutableStateOf("") }
    var pending by remember(route.channel, selected) { mutableStateOf<ConversationStarter?>(null) }
    fun start(starter: ConversationStarter?) {
        if (!canWrite || actions.busy != null) return
        val target = selected
        pending = starter
        actions.submitRecovering("create", { error ->
            val code = (error as? PageFailure)?.code?.removePrefix("HTTP_")?.toIntOrNull()
            if (code != null && code in 400..499 && code !in setOf(401, 408, 429)) pending = null
            copy("Could not start a conversation. Please try again.")
        }) {
            val thread = conversationCreateThread(session, route.channel, target, starter)
            pending = null
            if (starter == null) ConversationArrival.expect(thread)
            session.open(route.copy(thread = thread).threadPath)
        }
    }
    if (home) {
        NessieSearchField(input, { input = it }, placeholder = copy("Search conversations"))
        LaunchedEffect(input) {
            if (input.isNotBlank()) delay(250)
            query = input.trim()
        }
    }
    if (canWrite) {
        NessieButton(copy("New conversation"), { start(null) }, enabled = actions.busy == null,
            variant = NessieButtonVariant.Primary)
    }
    actions.error?.let { error ->
        val retry = pending?.takeIf { canWrite }
        if (retry == null) NessieErrorState(error, layout = NessieStateLayout.Inline)
        else NessieErrorState(error, layout = NessieStateLayout.Inline, onRetry = { start(retry) })
    }
    val ongoing = if (home) ConversationSummaryList(session, route, selected, revision, "conversation.ongoing",
        listOf("bound" to "only"), display = 5, search = query, allowMarkRead = true) else ConversationResults.Empty
    val exchanges = if (readsExchanges && query == input.trim()) {
        rememberConversationExchanges(session, selected, query)
    } else null
    val chats = ConversationSummaryList(session, route, selected, revision, "conversation.chats",
        if (home) listOf("bound" to "exclude") else emptyList(), search = query, allowMarkRead = true,
        exchanges = exchanges)
    if (!home) {
        // Beside a room, workspace threads stand in folds of their own.
        val folds = listOf("ticket", "document", "event").map { work ->
            key(work) {
                ConversationSummaryList(session, route, selected, revision, "conversation.fold.$work",
                    listOf("work" to work), fold = true, allowMarkRead = true)
            }
        }
        if ((folds + chats).all { it == ConversationResults.Empty }) NessieEmptyState(copy("No conversations yet"))
        return
    }
    if (query != input.trim()) return
    if (ongoing == ConversationResults.Empty && chats == ConversationResults.Empty) {
        when {
            query.isNotEmpty() -> NessieEmptyState(copy("No conversations match your search"))
            !canWrite -> NessieEmptyState(copy("No conversations yet"))
            else -> ConversationIdeas(session, route, bound.first { it.id == selected }, actions.busy == null) { question ->
                start(pending?.takeIf { it.question == question } ?: ConversationStarter(question))
            }
        }
    } else if (query.isEmpty() && (ongoing == ConversationResults.Items || chats == ConversationResults.Items)) {
        // The questions stay on the agent's own page after the first conversation.
        if (canWrite) ConversationIdeas(session, route, bound.first { it.id == selected }, actions.busy == null,
            intro = false) { question ->
            start(pending?.takeIf { it.question == question } ?: ConversationStarter(question))
        }
        var latest by remember(route.channel, selected, channel.optBoolean("startWithLatestConversation")) {
            mutableStateOf(channel.optBoolean("startWithLatestConversation"))
        }
        NessieSwitchRow(copy("Start with the latest conversation"), latest, { value ->
            actions.submit("latest", copy("Couldn't save this choice. Try again.")) {
                val response = session.exchange("/api/v1/agents/channels/${segment(route.channel)}/conversation-start",
                    "PATCH", JSONObject().put("startWithLatestConversation", value))
                latest = response.getJSONObject("data").getBoolean("startWithLatestConversation")
            }
        }, isBusy = actions.busy == "latest")
    }
}

internal fun conversationIdeas(questions: List<String>, fallback: String): List<String> =
    questions.filter { it.isNotBlank() && ChatSecretScan.capture(it) == null }
        .takeIf { it.size == 3 } ?: listOf(fallback)

@Composable
private fun ConversationIdeas(
    session: PageSession, route: ConversationRoute, agent: JSONObject, enabled: Boolean, intro: Boolean = true,
    onAsk: (String) -> Unit,
) {
    val copy = session.copy
    val path = conversationQuery("/api/v1/agents/${segment(agent.id)}/conversation-suggestions", "channelId" to route.channel)
    val ideas = readPageWithPolicy(path, 0, clearOnAccessLoss = true) {
        val questions = session.get(path).optJSONArray("questions")
        (0 until (questions?.length() ?: 0)).mapNotNull { index ->
            questions?.opt(index) as? String
        }
    }
    if (ideas.accessLost) return
    // The assistant is called what its team calls it, which the roster already says.
    val name = agent.conversationLabel().ifEmpty { copy("Personal Assistant") }
    if (intro) {
        NessieEmptyState(copy("Talk with %@", name), message = copy("Start a new conversation for each subject."))
    }
    NessieSection(title = copy("Try asking")) {
        // A tap immediately sends this text. Do not replace a tappable generic
        // question under the user's finger while the actual suggestions load.
        if (ideas.loading && ideas.value == null) {
            NessieSpinner(label = copy("Loading…"))
        } else {
            val questions = conversationIdeas(ideas.value.orEmpty(), copy("What can you help me with?"))
            questions.forEachIndexed { index, question ->
                key(index, question) {
                    NessieListRow(question, titleLines = Int.MAX_VALUE,
                        onClick = if (enabled) ({ onAsk(question) }) else null)
                }
            }
        }
    }
}

/** The way to the agent's documents, drawn only for a reader who may open them. */
@Composable
internal fun ConversationAgentDocumentsLink(
    session: PageSession, agent: JSONObject, beforeOpen: () -> Unit = {},
) {
    if (agent.id.isEmpty() || agent.optBoolean("systemManaged")) return
    val path = "/api/v1/agents/${segment(agent.id)}/docs"
    val docs = readPageWithPolicy(session.route.owner to path, 0, clearOnAccessLoss = true) { session.get(path) }
    val space = docs.value?.obj("space") ?: return
    if (docs.failed || !space.optBoolean("canRead") || space.id.isEmpty()) return
    NessieLink(session.copy("files.agentDocuments", agent.conversationLabel()), onClick = {
        beforeOpen()
        session.open(DocsOwner.Space(space.id).address(space.id, emptyList()))
    })
}
