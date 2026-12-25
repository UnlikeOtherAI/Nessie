package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

private const val LIST_POLL_MS = 30_000L
private const val THREAD_POLL_MS = 15_000L

/** A supervised member's conversations with agents, for reading only. */
@Composable
internal fun OrgSupervisedConversations(session: AdminSession, userId: String) {
    val copy = OrgCopy(session)
    val base = "/api/v1/identity/people/${segment(userId)}/supervision"
    var name by remember { mutableStateOf("") }
    val shownName = name.ifEmpty { session.adminText("common.unknownUser") }
    val allowed = session.viewer.isOwnerOrAdmin && session.viewer.teamId.isNotEmpty() && userId.isNotEmpty() &&
        userId != session.viewer.userId
    LaunchedEffect(userId) {
        try {
            name = session.envelope("/api/v1/identity/users").rows("data").firstOrNull { it.id == userId }
                ?.text("displayName").orEmpty()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // The conversations read without a name; "Unknown user" stands in for it.
        }
    }
    OrgScreen(session, if (allowed) copy.supervision("reader.title", "name" to shownName)
        else copy.supervision("reader.conversations")) {
        if (allowed) {
            OrgNote(copy.supervision("reader.readOnly", "name" to shownName))
            Threads(session, base, shownName)
        } else NessieEmptyState(copy.supervision("reader.loadFailed"), icon = NessieIconName.Lock)
    }
}

@Composable
private fun Threads(session: AdminSession, base: String, name: String) {
    val copy = OrgCopy(session)
    var reading by remember { mutableStateOf<JSONObject?>(null) }
    var memories by remember { mutableStateOf(session.query["conversation"] == "memories") }
    var followed by remember { mutableStateOf(false) }
    OrgLoaded(session, "$base/conversations", copy.supervision("reader.loadFailed"), poll = { LIST_POLL_MS }) {
            answer, _ ->
        val threads = answer.obj("data").rows("items")
        // An alert's link is only a choice from the list: a thread that is not in it stays closed.
        LaunchedEffect(answer) {
            if (!followed && threads.isNotEmpty()) {
                followed = true
                reading = threads.firstOrNull { it.text("threadId") == session.query["conversation"] }
            }
        }
        if (threads.isEmpty()) NessieEmptyState(copy.supervision("reader.empty", "name" to name),
            icon = NessieIconName.Message)
        else NessieSection(footer = if (answer.obj("data").optBoolean("truncated"))
            copy.supervision("reader.truncated") else null) {
            for (thread in threads) key(thread.text("threadId")) { ThreadRow(session, thread) { reading = thread } }
        }
        NessieSection {
            NessieListRow(copy.supervision("reader.memories"),
                subtitle = copy.supervision("reader.memoriesHint", "name" to name),
                leading = NessieRowLeading.Icon(NessieIconName.Info), accessory = NessieRowAccessory.Chevron,
                onClick = { memories = true })
            NessieListRow(copy.supervision("reader.alertSettings"),
                leading = NessieRowLeading.Icon(NessieIconName.Notifications), accessory = NessieRowAccessory.Chevron,
                onClick = { session.open("/admin/personal/notifications") })
        }
    }
    reading?.let { thread ->
        NessieSheet(threadTitle(session, thread), isPresented = true, onClose = { reading = null },
            subtitle = copy.supervision("reader.readOnlyBadge"), size = NessieSheetSize.Large) {
            ThreadReader(session, base + "/conversations/" + segment(thread.text("threadId")), thread)
        }
    }
    if (memories) NessieSheet(copy.supervision("reader.memories"), isPresented = true, onClose = { memories = false },
        subtitle = copy.supervision("reader.readOnlyBadge"), size = NessieSheetSize.Large) {
        Memories(session, base, name)
    }
}

private fun agentNames(session: AdminSession, thread: JSONObject): String =
    thread.rows("agents").joinToString(", ") { OrgCopy(session).agent(it) }

private fun threadTitle(session: AdminSession, thread: JSONObject): String = thread.text("title").ifEmpty {
    if (thread.text("kind") == "group") thread.text("roomLabel") else agentNames(session, thread)
}

@Composable
private fun ThreadRow(session: AdminSession, thread: JSONObject, open: () -> Unit) {
    val copy = OrgCopy(session)
    val unchecked = thread.optBoolean("unchecked")
    val agents = "agents" to agentNames(session, thread)
    val source = if (thread.text("kind") == "group") copy.supervision("reader.group", agents)
        else copy.supervision("reader.withAgents", agents)
    val hint = if (unchecked) copy.supervision("reader.uncheckedHint") else ""
    NessieListRow(threadTitle(session, thread),
        subtitle = listOf(source, OrgFormat.moment(session, thread.text("lastMessageAt")), hint)
            .filter(String::isNotEmpty).joinToString("\n"),
        leading = if (unchecked) NessieRowLeading.Icon(NessieIconName.ShieldAlert, NessieTone.Warning)
        else NessieRowLeading.Icon(NessieIconName.Message),
        accessory = if (unchecked) NessieRowAccessory.Pill(copy.supervision("reader.unchecked"), NessieTone.Warning)
        else NessieRowAccessory.Chevron, subtitleLines = 6, onClick = open)
}

@Composable
private fun Memories(session: AdminSession, base: String, name: String) {
    val copy = OrgCopy(session)
    OrgLoaded(session, "$base/memories", copy.supervision("reader.loadFailed"), poll = { LIST_POLL_MS }) {
            answer, _ ->
        val memories = answer.obj("data").rows("items")
        if (answer.obj("data").text("memoryService") == "unavailable") OrgNote(
            copy.supervision("reader.memoryServiceUnavailable"), NessieTone.Warning)
        if (memories.isEmpty()) NessieEmptyState(copy.supervision("reader.memoriesEmpty", "name" to name))
        else NessieSection {
            memories.forEachIndexed { index, memory ->
                key(memory.id.ifEmpty { index.toString() }) {
                    NessieListRow(memory.text("text"), subtitle = listOf(memory.obj("agent").text("name"),
                        OrgFormat.moment(session, memory.text("createdAt"))).filter(String::isNotEmpty)
                        .joinToString(" · "), titleLines = 30)
                }
            }
        }
    }
}

/** One conversation, oldest first, with earlier pages above. */
@Composable
private fun ThreadReader(session: AdminSession, path: String, thread: JSONObject) {
    val copy = OrgCopy(session)
    val earlier = rememberOrgAction()
    val failure = copy.supervision("reader.loadFailed")
    // Every message read so far. What scrolled out of the newest page stays on screen.
    var messages by remember { mutableStateOf<Map<String, JSONObject>?>(null) }
    var cursor by remember { mutableStateOf("") }
    var problem by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    fun next(answer: JSONObject): String =
        answer.obj("meta").let { if (it.optBoolean("hasMore")) it.text("nextCursor") else "" }
    fun held(answer: JSONObject) =
        answer.rows("data").filter { it.text("threadId") == thread.text("threadId") }.associateBy { it.id }
    LaunchedEffect(attempt) {
        problem = null
        while (true) {
            try {
                val answer = session.envelope("$path/messages")
                if (messages == null) cursor = next(answer)
                messages = messages.orEmpty() + held(answer)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                problem = failure
                return@LaunchedEffect
            }
            delay(THREAD_POLL_MS)
        }
    }
    problem?.let { NessieErrorState(it, layout = NessieStateLayout.Inline, onRetry = { attempt++ }) }
    val shown = messages?.values?.sortedBy { it.text("createdAt") }
    if (shown == null) {
        if (problem == null) NessieSpinner()
        return
    }
    if (cursor.isNotEmpty()) OrgButton(copy.supervision("reader.earlier"), loading = earlier.busy) {
        earlier.run("earlier", { failure }) {
            val answer = session.envelope("$path/messages?before=" + adminQuery(cursor))
            messages = held(answer) + messages.orEmpty()
            cursor = next(answer)
        }
    }
    OrgProblem(session, earlier)
    if (shown.isEmpty()) NessieEmptyState(copy.supervision("reader.noMessages"), icon = NessieIconName.Message)
    else NessieSection {
        for (message in shown) key(message.id) { SupervisedMessage(session, path, thread, message) }
    }
}

@Composable
private fun SupervisedMessage(session: AdminSession, path: String, thread: JSONObject, message: JSONObject) {
    val opener = rememberOrgFileOpener(session)
    var files by remember { mutableStateOf(emptyList<JSONObject>()) }
    var failed by remember { mutableStateOf(false) }
    var attempt by remember { mutableIntStateOf(0) }
    val deleted = message.text("deletedAt").isNotEmpty()
    val restricted = message.optBoolean("restricted")
    val reads = !deleted && !restricted && (message.orgNumber("attachmentCount") ?: 1.0) > 0
    LaunchedEffect(attempt, reads) {
        failed = false
        if (!reads) return@LaunchedEffect
        try {
            // The conversation's own routes, which are the only ones a supervisor may read its files by.
            files = session.envelope(path + "/messages/" + segment(message.id) + "/attachments").rows("data")
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            failed = true
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
        NessieListRow(author(session, thread, message), subtitle = when {
            deleted -> session.adminText("channels.messageFeed.deleted")
            restricted -> session.adminText("channels.child.restrictedWithheld")
            else -> session.page.copy.messageText(message)
        }, meta = OrgFormat.moment(session, message.text("createdAt")), subtitleLines = 200)
        if (failed) NessieErrorState(OrgCopy(session).supervision("reader.loadFailed"),
            layout = NessieStateLayout.Inline, onRetry = { attempt++ })
        for (file in files) key(file.id) {
            NessiePageMargin {
                NessieAttachmentPill(file.text("filename"), detail = when (file.id) {
                    opener.running -> session.adminText("common.attachment.downloading")
                    opener.failed -> session.adminText("common.attachment.downloadFailed")
                    else -> session.adminText("common.attachment.download")
                }, icon = if (file.text("kind") == "image") NessieIconName.Image else NessieIconName.File,
                    onClick = {
                        opener.open(file.id, file.text("filename"), file.text("mimeType"),
                            path + "/attachments/" + segment(file.id))
                    })
            }
        }
    }
}

private fun author(session: AdminSession, thread: JSONObject, message: JSONObject): String =
    when (message.text("role")) {
        "system" -> session.adminText("channels.child.systemName")
        "assistant" -> thread.rows("agents").firstOrNull { it.id == message.text("agentId") }
            ?.let { OrgCopy(session).agent(it) } ?: session.adminText("channels.child.genericAgent")
        else -> message.obj("author").text("displayName").ifEmpty { session.adminText("common.unknownUser") }
    }
