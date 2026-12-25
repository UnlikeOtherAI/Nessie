package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/** What of a child's chats is open: one chat, or what helpers remembered. */
internal sealed interface FamilyChildOpen {
    data class Chat(val threadId: String) : FamilyChildOpen
    data object Memories : FamilyChildOpen
}

private fun PageSession.familyReadWord(key: String, vararg values: Pair<String, Any?>) =
    famHome("shell.supervision.reader.$key", *values)

internal fun familySupervisionPath(userId: String) = "${familyPersonPath(userId)}/supervision"

internal fun PageSession.familyChatTitle(chat: JSONObject): String = chat.text("title").ifEmpty {
    if (chat.text("kind") == "group") chat.text("roomLabel")
    else famList(chat.rows("agents").map { familyChildAgentName(it) })
}

private fun PageSession.familyChatWhen(value: String): String? =
    if (value.isEmpty()) null else copy.date(value)

@Composable
internal fun FamilyChildChatList(
    session: PageSession,
    chats: FamilyUncachedRead<JSONObject>,
    childName: String,
    open: FamilyChildOpen?,
    retry: () -> Unit,
    choose: (FamilyChildOpen) -> Unit,
) {
    NessiePageMargin { NessieNotice(session.familyReadWord("readOnly", "name" to childName)) }
    val value = chats.value
    when {
        value == null && chats.failed -> NessieErrorState(session.familyReadWord("loadFailed"), onRetry = retry)
        value == null -> NessieSkeleton(variant = NessieSkeletonVariant.List)
        value.rows("items").isEmpty() ->
            NessieEmptyState(session.familyReadWord("empty", "name" to childName), icon = NessieIconName.Message)
        else -> NessieSection(
            title = session.familyReadWord("conversations"),
            footer = if (value.optBoolean("truncated")) session.familyReadWord("truncated") else null,
        ) {
            value.rows("items").forEach { chat ->
                val id = chat.text("threadId")
                key(id) {
                    val agents = session.famList(chat.rows("agents").map { session.familyChildAgentName(it) })
                    val group = if (chat.text("kind") == "group") "group" else "withAgents"
                    val unchecked = chat.optBoolean("unchecked")
                    NessieListRow(
                        session.familyChatTitle(chat),
                        subtitle = familyDetails(
                            session.familyReadWord(group, "agents" to agents),
                            session.familyChatWhen(chat.text("lastMessageAt")),
                        ),
                        subtitleLines = 3,
                        leading = NessieRowLeading.Icon(NessieIconName.Message),
                        accessory = if (unchecked) {
                            NessieRowAccessory.Pill(session.familyReadWord("unchecked"), NessieTone.Warning)
                        } else {
                            NessieRowAccessory.Chevron
                        },
                        isSelected = open == FamilyChildOpen.Chat(id),
                        onClick = { choose(FamilyChildOpen.Chat(id)) },
                    )
                }
            }
        }
    }
    NessieSection {
        NessieListRow(
            session.familyReadWord("memories"),
            subtitle = session.familyReadWord("memoriesHint", "name" to childName),
            leading = NessieRowLeading.Icon(NessieIconName.Sparkles),
            accessory = NessieRowAccessory.Chevron,
            isSelected = open == FamilyChildOpen.Memories,
            onClick = { choose(FamilyChildOpen.Memories) },
        )
    }
}

/** The pages of one supervised chat, held in memory only. */
private class FamilyChildPageOfMessages(val rows: List<JSONObject>, val older: String)

private suspend fun PageSession.familyChildMessages(thread: String, before: String): FamilyChildPageOfMessages {
    var path = "$thread/messages"
    if (before.isNotEmpty()) path += "?before=" + segment(before)
    val read = page(path)
    val meta = read.obj("meta")
    return FamilyChildPageOfMessages(
        read.rows("data"), if (meta.optBoolean("hasMore")) meta.text("nextCursor") else "",
    )
}

/** One chat, read-only and in plain text, newest at the bottom. */
@Composable
internal fun FamilyChildFeed(session: PageSession, userId: String, threadId: String, chat: JSONObject?) {
    val thread = "${familySupervisionPath(userId)}/conversations/${segment(threadId)}"
    val scope = rememberCoroutineScope()
    val presented = LocalPagePresented.current
    var rows by remember(thread) { mutableStateOf<List<JSONObject>?>(null) }
    var older by remember(thread) { mutableStateOf("") }
    var failed by remember(thread) { mutableStateOf(false) }
    var loadingOlder by remember(thread) { mutableStateOf(false) }
    var attempt by remember(thread) { mutableIntStateOf(0) }

    // Read again while open, as the web does, keeping the earlier pages already shown.
    LaunchedEffect(thread, attempt, presented) {
        while (presented) {
            try {
                val read = session.familyChildMessages(thread, "")
                val shown = rows
                if (shown == null) {
                    rows = read.rows
                    older = read.older
                } else {
                    val fresh = read.rows.map { it.id }.toSet()
                    val first = read.rows.firstOrNull()?.text("createdAt").orEmpty()
                    rows = shown.filter { it.id !in fresh && it.text("createdAt") < first } + read.rows
                }
                failed = false
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                if (error.accessLost) rows = null
                failed = rows == null
            }
            delay(15_000)
        }
    }

    if (chat?.optBoolean("unchecked") == true) {
        NessiePageMargin { NessieNotice(session.familyReadWord("uncheckedHint"), tone = NessieTone.Warning) }
    }
    val shown = rows
    when {
        shown == null && failed -> NessieErrorState(
            session.familyReadWord("loadFailed"),
            onRetry = {
                failed = false
                attempt++
            },
        )
        shown == null -> NessieSkeleton(variant = NessieSkeletonVariant.List)
        shown.isEmpty() -> NessieEmptyState(session.familyReadWord("noMessages"), icon = NessieIconName.Message)
        else -> {
            if (older.isNotEmpty()) NessiePageMargin {
                NessieButton(
                    session.familyReadWord("earlier"),
                    {
                        if (!loadingOlder) scope.launch {
                            loadingOlder = true
                            try {
                                val read = session.familyChildMessages(thread, older)
                                val held = rows.orEmpty()
                                val known = held.map { it.id }.toSet()
                                rows = read.rows.filter { it.id !in known } + held
                                older = read.older
                            } catch (cancelled: CancellationException) {
                                throw cancelled
                            } catch (error: Exception) {
                                if (error.accessLost) {
                                    rows = null
                                    failed = true
                                }
                            } finally {
                                loadingOlder = false
                            }
                        }
                    },
                    variant = NessieButtonVariant.Secondary, fullWidth = true, isLoading = loadingOlder,
                )
            }
            shown.forEach { message -> key(message.id) { FamilyChildMessage(session, thread, chat, message) } }
        }
    }
}

@Composable
private fun FamilyChildMessage(session: PageSession, thread: String, chat: JSONObject?, message: JSONObject) {
    val copy = session.copy
    val assistant = message.text("role") == "assistant"
    val agent = chat?.rows("agents")?.firstOrNull { it.id == message.text("agentId") }
    val author = if (assistant) {
        agent?.let { session.familyChildAgentName(it) } ?: session.fam("chat.nessie")
    } else {
        session.famHouseName(message.obj("author").text("displayName"))
    }
    val restricted = message.optBoolean("restricted")
    val deleted = message.text("deletedAt").isNotEmpty()
    NessieMessageRow(
        author, copy.date(message.text("createdAt")),
        { NessieAvatar(author, icon = if (assistant) NessieIconName.Bot else null) },
        text = when {
            deleted -> copy("Message deleted")
            restricted -> copy("This reply used sources you don’t have access to, so it isn’t shown.")
            else -> message.text("content")
        },
        note = if (!deleted && message.text("editedAt").isNotEmpty()) copy("(edited)") else null,
    ) {
        if (!restricted && !deleted && message.optInt("attachmentCount", -1) != 0) {
            FamilyChildFiles(session, thread, message.id)
        }
    }
}

/** The files of one supervised message, opened from the supervisors' own addresses. */
@Composable
private fun FamilyChildFiles(session: PageSession, thread: String, messageId: String) {
    val actions = rememberActions()
    val saver = rememberMailFileSaver(session, actions)
    val path = "$thread/messages/${segment(messageId)}/attachments"
    val files = familyUncachedRead("${session.route.owner}:$path", actions.version) { session.projRows(path) }
    if (files.value == null && files.failed) {
        NessieNotice(session.famHouse("files.attachmentsLoadError"), tone = NessieTone.Danger)
    }
    actions.error?.let { NessieNotice(it, tone = NessieTone.Danger) }
    files.value.orEmpty().forEach { file ->
        key(file.id) {
            PageAttachment(
                session, actions, file.text("filename"), "$thread/attachments/${segment(file.id)}",
                file.text("mime"), saver,
                sizeBytes = file.text("sizeBytes").toLongOrNull() ?: -1,
            )
        }
    }
}

/** What helpers remembered from the child's chats. */
@Composable
internal fun FamilyChildMemories(session: PageSession, userId: String, childName: String) {
    val actions = rememberActions()
    val presented = LocalPagePresented.current
    var tick by remember { mutableIntStateOf(0) }
    LaunchedEffect(userId, presented) {
        while (presented) {
            delay(30_000)
            tick++
        }
    }
    val path = "${familySupervisionPath(userId)}/memories"
    val read = familyUncachedRead("${session.route.owner}:$path", actions.version + tick) { session.projObj(path) }
    val value = read.value
    when {
        value == null && read.failed ->
            NessieErrorState(session.familyReadWord("loadFailed"), onRetry = { actions.refresh() })
        value == null -> NessieSkeleton(variant = NessieSkeletonVariant.List)
        else -> {
            if (value.text("memoryService") == "unavailable") NessiePageMargin {
                NessieNotice(session.familyReadWord("memoryServiceUnavailable"), tone = NessieTone.Warning)
            }
            val items = value.rows("items")
            if (items.isEmpty()) {
                NessieEmptyState(
                    session.familyReadWord("memoriesEmpty", "name" to childName), icon = NessieIconName.Sparkles,
                )
            } else {
                NessieSection(title = session.familyReadWord("memories")) {
                    items.forEach { memory ->
                        key(memory.id) {
                            val agent = memory.optJSONObject("agent")
                            NessieListRow(
                                memory.text("text"),
                                subtitle = familyDetails(
                                    agent?.let { session.familyChildAgentName(it) },
                                    session.familyChatWhen(memory.text("createdAt")),
                                ),
                                titleLines = 100,
                            )
                        }
                    }
                }
            }
        }
    }
}
