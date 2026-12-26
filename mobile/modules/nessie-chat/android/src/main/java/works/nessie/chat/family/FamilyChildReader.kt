package works.nessie.chat

import android.content.ClipData
import android.content.Context
import android.content.Intent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.core.content.FileProvider
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/**
 * Opens one of the family's files. What the app can draw (a picture, a PDF, a document) it draws
 * itself, from a copy that is gone when the sheet closes; anything else goes to the phone's own
 * viewer. Nothing of the Safe or of a child's chat is opened in a browser.
 */
internal class FamilyFileOpener {
    class Shown(val name: String, val path: String, val kind: PreviewKind)

    var shown by mutableStateOf<Shown?>(null)

    /** The id of the file being fetched. */
    var opening by mutableStateOf<String?>(null)
        private set

    /** `path` answers where the bytes are; it may read the server first to find out. */
    fun open(
        session: PageSession, context: Context, scope: CoroutineScope, id: String, name: String, mime: String,
        failed: () -> Unit, path: suspend () -> String,
    ) {
        if (opening != null) return
        opening = id
        scope.launch {
            try {
                val source = path()
                val kind = attachmentPreviewKind(mime, name)
                if (kind != null) {
                    shown = Shown(name, source, kind)
                } else {
                    val file = pageCacheFile(session.download(source, name), context.cacheDir)
                    val uri = FileProvider.getUriForFile(context, "${context.packageName}.FileSystemFileProvider", file)
                    val type = mime.substringBefore(';').trim().ifEmpty { "application/octet-stream" }
                    val intent = Intent(Intent.ACTION_VIEW).setDataAndType(uri, type)
                    intent.clipData = ClipData.newRawUri(name, uri)
                    intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    if (session.active()) context.openSystemChooser(intent, name)
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                failed()
            } finally {
                opening = null
            }
        }
    }
}

/** Shows what `opener` fetched. */
@Composable
internal fun FamilyFilePreview(session: PageSession, opener: FamilyFileOpener) {
    opener.shown?.let { file ->
        ScopedAttachmentPreview(session, file.name, file.path, file.kind, { opener.shown = null })
    }
}

private class FamilyChildChat(
    val child: FamilyChild,
    /** The chat's row from the child's list; null when it is no longer among the newest. */
    val chat: JSONObject?,
    val messages: List<JSONObject>,
    val cursor: String?,
)

private fun orderedMessages(messages: List<JSONObject>): List<JSONObject> =
    messages.distinctBy { it.id }.sortedWith(compareBy({ it.text("createdAt") }, { it.id }))

private fun nextCursor(page: JSONObject): String? =
    page.obj("meta").takeIf { it.optBoolean("hasMore") }?.text("nextCursor")?.ifEmpty { null }

private suspend fun PageSession.childName(userId: String): String =
    familyOptional {
        projObj("/api/v1/identity/people?team=${segment(route.team)}&status=ACTIVE&limit=100").rows("items")
    }?.firstOrNull { it.text("userId") == userId }?.text("displayName")?.trim().orEmpty()

/**
 * `/family/parents/children/:userId/chats/:threadId` — one of a child's chats with helpers, for a
 * parent to read. Nothing here writes to the chat: there is no composer, no reaction and no read
 * receipt. Under it, a parent can add a house rule for the helper they have just read.
 */
@Composable
internal fun FamilyChildChatPage(session: PageSession, userId: String, thread: String) {
    val scope = rememberCoroutineScope()
    val opener = remember { FamilyFileOpener() }
    var phase by remember { mutableStateOf<NessieLoadPhase<FamilyChildChat>>(NessieLoadPhase.Loading) }
    var revision by remember { mutableIntStateOf(0) }
    var earlier by remember { mutableStateOf(false) }
    var refusal by remember { mutableStateOf<String?>(null) }
    val base = "/api/v1/identity/people/${segment(userId)}/supervision/conversations/${segment(thread)}"

    suspend fun load() {
        val read = familyOptional {
            coroutineScope {
                val chats = async { familyOptional { FamilySupervision.conversations(session, userId).rows("items") } }
                val name = async { session.childName(userId) }
                val page = session.page("$base/messages")
                val before = (phase as? NessieLoadPhase.Loaded)?.value?.takeIf { it.messages.isNotEmpty() }
                // Earlier pages already read stay; the newest page is laid over them.
                FamilyChildChat(
                    FamilyChild(userId, name.await().ifEmpty { session.fam("chat.someone") }),
                    chats.await()?.firstOrNull { it.text("threadId") == thread },
                    orderedMessages(page.rows("data") + before?.messages.orEmpty()),
                    if (before != null) before.cursor else nextCursor(page))
            }
        }
        if (read != null) {
            phase = NessieLoadPhase.Loaded(read)
        } else if (phase !is NessieLoadPhase.Loaded) {
            phase = NessieLoadPhase.Failed(session.fam("shell.supervision.reader.loadFailed"))
        }
    }

    LaunchedEffect(session.route.owner, revision, LocalGrantRevision.current) {
        // A chat left open keeps up with what is said in it.
        while (true) {
            load()
            delay(20_000)
        }
    }

    fun readEarlier() {
        val loaded = (phase as? NessieLoadPhase.Loaded)?.value ?: return
        val cursor = loaded.cursor ?: return
        if (earlier) return
        earlier = true
        scope.launch {
            familyOptional { session.page("$base/messages?before=${segment(cursor)}") }?.let { page ->
                val now = (phase as? NessieLoadPhase.Loaded)?.value ?: loaded
                phase = NessieLoadPhase.Loaded(
                    FamilyChildChat(now.child, now.chat, orderedMessages(page.rows("data") + now.messages), nextCursor(page)))
            }
            earlier = false
        }
    }

    val shown = (phase as? NessieLoadPhase.Loaded)?.value
    NessieScreen(
        Modifier.testTag("family.child.chat"),
        surface = NessieScreenSurface.Grouped,
        onRefresh = { load() },
        topBar = {
            NessieTopBar(
                shown?.chat?.let(session::childChatTitle) ?: session.fam("parents.child.chatTitle"),
                leading = familyLeading(session),
            )
        },
    ) {
        NessieLoadState(phase, skeleton = NessieSkeletonVariant.Detail, onRetry = { revision++ }) { loaded ->
            val helpers = loaded.chat?.rows("agents").orEmpty()
            FamilyStack {
                NessieNotice(
                    session.fam("shell.supervision.reader.readOnly", "name" to loaded.child.name),
                    title = session.fam("shell.supervision.reader.readOnlyBadge"), tone = NessieTone.Info,
                )
                if (loaded.chat?.optBoolean("unchecked") == true) {
                    NessieNotice(
                        session.fam("shell.supervision.reader.uncheckedHint"),
                        title = session.fam("shell.supervision.reader.unchecked"), tone = NessieTone.Warning,
                    )
                }
            }
            refusal?.let { FamilyRefusalLine(it) }
            if (loaded.cursor != null) {
                NessiePageMargin {
                    NessieButton(
                        session.fam("shell.supervision.reader.earlier"), ::readEarlier,
                        variant = NessieButtonVariant.Plain, fullWidth = true, isLoading = earlier,
                    )
                }
            }
            if (loaded.messages.isEmpty()) {
                NessieEmptyState(session.fam("shell.supervision.reader.noMessages"), icon = NessieIconName.Message)
            }
            loaded.messages.filter { it.text("role") != "system" }.forEach { message ->
                key(message.id) {
                    FamilyChildMessage(session, message, loaded.child, helpers, base, opener) {
                        refusal = session.fam("shell.supervision.reader.loadFailed")
                    }
                }
            }
            if (helpers.isNotEmpty()) FamilyChatHouseRule(session, loaded.child, helpers)
        }
    }
    FamilyFilePreview(session, opener)
}

@Composable
private fun FamilyChildMessage(
    session: PageSession, message: JSONObject, child: FamilyChild, helpers: List<JSONObject>, base: String,
    opener: FamilyFileOpener, failed: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current.applicationContext
    val helper = message.text("role") == "assistant"
    // Who said it: the name the message carries, the helper's from the chat's row, or the child.
    val author = message.obj("author").conversationLabel().ifEmpty {
        if (!helper) child.name
        else helpers.firstOrNull { it.id == message.text("agentId") }?.text("name") ?: session.fam("parents.rule.helpers")
    }
    val locale = session.copy.locale
    val time = FamilyDay.instant(message.text("createdAt"))
        ?.let { familyDetails(FamilyDay.dayAndMonth(it, locale), FamilyDay.time(it, locale)) }.orEmpty()
    val restricted = message.optBoolean("restricted")
    val deleted = message.text("deletedAt").isNotEmpty()
    NessieMessageRow(
        author, time, { NessieAvatar(author, icon = if (helper) NessieIconName.Bot else null, size = NessieAvatarSize.Sm) },
        text = when {
            restricted -> session.copy("Restricted message")
            deleted -> session.copy("Message deleted")
            else -> null
        },
        side = NessieMessageSide.TheirsNamed,
    ) {
        if (!restricted && !deleted) {
            NessieBubble(isMine = false) { TranscriptText(session, session.copy.messageText(message)) }
            if (message.optInt("attachmentCount") >= 1) {
                val files = produceState(emptyList<JSONObject>(), message.id) {
                    value = familyOptional { session.projRows("$base/messages/${segment(message.id)}/attachments") }
                        .orEmpty()
                }.value
                Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s6)) {
                    files.forEach { file ->
                        val mime = file.text("mime")
                        NessieAttachmentPill(
                            file.text("filename"),
                            icon = if (mime.startsWith("image/")) NessieIconName.FileImage else NessieIconName.File,
                            progress = if (opener.opening == file.id) 0f else null,
                            onClick = {
                                opener.open(session, context, scope, file.id, file.text("filename"), mime, failed) {
                                    "$base/attachments/${segment(file.id)}"
                                }
                            },
                        )
                    }
                }
            }
        }
    }
}

/** `/family/parents/children/:userId/memories` — what helpers remembered from a child's chats. */
@Composable
internal fun FamilyChildMemoriesPage(session: PageSession, userId: String) {
    val actions = rememberActions()
    val read = familyUncachedRead(session.route.owner to userId, actions.version) {
        coroutineScope {
            val name = async { session.childName(userId) }
            session.projObj("/api/v1/identity/people/${segment(userId)}/supervision/memories") to name.await()
        }
    }
    val answer = read.value?.first
    val name = read.value?.second.orEmpty()
    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        onRefresh = { actions.refresh() },
        topBar = {
            NessieTopBar(
                if (name.isEmpty()) session.fam("shell.supervision.reader.memories")
                else session.fam("parents.child.memoriesTitle", "name" to name),
                leading = familyLeading(session),
            )
        },
    ) {
        when {
            answer == null && read.failed ->
                NessieErrorState(session.fam("shell.supervision.reader.loadFailed"), onRetry = actions::refresh)
            answer == null -> NessieSkeleton()
            else -> {
                if (answer.text("memoryService") == "unavailable") {
                    NessiePageMargin {
                        NessieNotice(
                            session.fam("shell.supervision.reader.memoryServiceUnavailable"), tone = NessieTone.Warning)
                    }
                }
                val memories = answer.rows("items")
                if (memories.isEmpty()) {
                    NessieEmptyState(
                        session.fam("shell.supervision.reader.memoriesEmpty", "name" to name),
                        icon = NessieIconName.Sparkles,
                    )
                } else {
                    NessieSection(Modifier.testTag("family.child.memories")) {
                        memories.forEach { memory ->
                            val said = FamilyDay.instant(memory.text("createdAt"))
                                ?.let { FamilyDay.dayAndMonth(it, session.copy.locale) }
                            NessieListRow(
                                memory.text("text"), subtitle = familyDetails(memory.obj("agent").text("name"), said),
                                leading = NessieRowLeading.Icon(NessieIconName.Sparkles), titleLines = 12,
                            )
                        }
                    }
                }
            }
        }
    }
}
