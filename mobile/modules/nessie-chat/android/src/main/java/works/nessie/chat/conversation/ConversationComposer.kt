package works.nessie.chat

import android.content.SharedPreferences
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest
import java.util.UUID
import works.nessie.ui.*

internal class ConversationDraft(private val store: SharedPreferences, private val key: String) {
    private val saved = runCatching { JSONObject(store.getString(key, "{}").orEmpty()) }.getOrDefault(JSONObject())
    var text by mutableStateOf(saved.text("content"))
    var files by mutableStateOf(saved.rows("files"))
    var attempt by mutableStateOf(saved.optJSONObject("attempt"))
    var mentions by mutableStateOf(saved.rows("mentions"))
    var alsoSend by mutableStateOf(saved.optBoolean("alsoSend"))
    var confirmation by mutableStateOf(saved.optBoolean("confirmation"))
    var goal by mutableStateOf(saved.optBoolean("goal"))
    var sending by mutableStateOf(false)

    // A held value lives in memory only. Do not include it in the recoverable draft.
    private fun snapshot() = JSONObject().put("content", if (ChatSecretScan.capture(text) == null) text else "")
            .put("files", JSONArray(files))
            .put("mentions", JSONArray(mentions)).put("alsoSend", alsoSend)
            .put("confirmation", confirmation).put("goal", goal).putOpt("attempt", attempt)

    fun save() {
        store.edit().putString(key, snapshot().toString()).apply()
    }

    suspend fun checkpoint() {
        val payload = snapshot().toString()
        withContext(Dispatchers.IO) { check(store.edit().putString(key, payload).commit()) }
    }

    suspend fun settled() {
        withContext(Dispatchers.IO) { check(store.edit().remove(key).commit()) }
        text = ""
        files = emptyList()
        attempt = null
        mentions = emptyList()
        alsoSend = false
        confirmation = false
        goal = false
    }
}

@Composable
internal fun rememberConversationDraft(session: PageSession, route: ConversationRoute): ConversationDraft {
    val context = LocalContext.current
    val scope = session.route
    return remember(scope.origin, scope.organization, scope.team, scope.user, route.channel, route.thread, route.root) {
        val destination = listOf(scope.origin, scope.organization, scope.team, scope.user,
            route.channel, route.thread, route.root).joinToString("\u0000")
        val key = MessageDigest.getInstance("SHA-256").digest(destination.toByteArray()).joinToString("") {
            "%02x".format(it)
        }
        ConversationDraft(context.getSharedPreferences("nessie-conversation-drafts", 0), key)
    }
}

internal data class ConversationStarter(val question: String, val id: String = UUID.randomUUID().toString())

internal suspend fun conversationCreateThread(
    session: PageSession, channel: String, agent: String, starter: ConversationStarter? = null,
): String {
    val body = JSONObject().put("channelId", channel)
    if (starter != null) body.put("message", starter.question).put("clientMessageId", starter.id)
    val result = session.post("/api/v1/agents/${segment(agent)}/conversations", body)
    return result.obj("conversation").id.takeIf { it.isNotEmpty() } ?: throw PageFailure("CONVERSATION_UNAVAILABLE")
}

@Composable
internal fun ConversationComposer(
    session: PageSession,
    route: ConversationRoute,
    channel: JSONObject,
    agent: JSONObject?,
    agentHome: Boolean,
    agents: List<JSONObject>,
    draft: ConversationDraft,
    state: ConversationTranscriptState,
    family: Boolean,
    workTools: Boolean = false,
    recipients: List<JSONObject>? = null,
    resolveNew: (suspend () -> Pair<String, String>)? = null,
    placeholder: String? = null,
) {
    val copy = session.copy
    val context = LocalContext.current
    val actions = rememberActions()
    var held by remember(draft) { mutableStateOf<HeldCredential?>(null) }
    var oversized by remember(draft) { mutableStateOf(false) }
    var tools by remember { mutableStateOf(false) }
    var computer by remember { mutableStateOf(false) }
    var browser by remember { mutableStateOf(false) }
    var device by remember(route.thread) { mutableStateOf<JSONObject?>(null) }
    val plain = family || recipients != null
    val top = workTools && !plain && route.root.isEmpty() && route.thread.isNotEmpty() && !agentHome
    val bound = if (channel.text("systemChannelType") == "personal_assistant" ||
        agent?.text("agentKind") == "personal_assistant") emptyList() else agents.filter { it.conversationServes(route.channel) }
    val activeCall by AgentCalls.current.collectAsState()
    var recording by remember { mutableStateOf(false) }
    var research by remember { mutableStateOf(false) }
    val members = readPage(route.channelApi to recipients, actions.version) {
        recipients ?: session.page("${route.channelApi}/members").rows("data")
    }
    val pickFiles = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        if (uris.isEmpty() || draft.attempt != null) return@rememberLauncherForActivityResult
        actions.submitRecovering("files", { error ->
            if ((error as? PageFailure)?.code == "TOO_MANY_FILES") copy("You can attach up to %lld files per message.", 10)
            else copy("Could not read the selected file.")
        }) {
            if (uris.size + draft.files.size > 10) throw PageFailure("TOO_MANY_FILES")
            for (uri in uris) {
                val resolver = context.contentResolver
                val local = withContext(Dispatchers.IO) {
                    val name = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use {
                        if (!it.moveToFirst()) return@use null
                        val size = it.getColumnIndex(OpenableColumns.SIZE)
                        if (size >= 0 && !it.isNull(size)) require(it.getLong(size) <= 25L * 1024 * 1024)
                        it.getColumnIndex(OpenableColumns.DISPLAY_NAME).takeIf { column -> column >= 0 }?.let(it::getString)
                    } ?: copy("Files")
                    name to (resolver.getType(uri) ?: "application/octet-stream")
                }
                val uploaded = session.upload(uri.toString(), local.first, local.second, maxBytes = 25L * 1024 * 1024)
                if (uploaded.id.isEmpty()) throw PageFailure("ATTACHMENT_UNAVAILABLE")
                if (uploaded.text("filename").isEmpty()) uploaded.put("filename", local.first)
                draft.files = draft.files + uploaded
                draft.save()
            }
        }
    }
    var audience by remember(route) { mutableStateOf<ConversationAudience?>(null) }
    fun trigger(prefix: String) {
        tools = false
        draft.text = draft.text.let { if (it.isEmpty() || it.last().isWhitespace()) it else "$it " } + prefix
        draft.save()
    }
    val mentionStart = if (plain) draft.text.lastIndexOf('@') else draft.text.lastIndexOfAny(charArrayOf('@', '#'))
    val roomMention = draft.text.getOrNull(mentionStart) == '#'
    val mentionQuery = if (mentionStart >= 0) draft.text.substring(mentionStart + 1) else ""
    val wantsMention = draft.attempt == null && actions.busy == null && audience == null && mentionStart >= 0 && mentionQuery.none { it.isWhitespace() } &&
        (mentionStart == 0 || draft.text[mentionStart - 1].isWhitespace())
    val roomAgents = agents.filter {
        (!family || it.text("agentKind") == "personal_assistant" || !it.optBoolean("systemManaged")) &&
            (recipients != null || it.id == agent?.id || it.conversationServes(route.channel))
    }
    val needsDirectory = recipients == null && draft.text.indices.any { isMentionStart(draft.text, it) }
    val directory = readPage(route.channel to needsDirectory, actions.version) {
        if (needsDirectory) session.page("/api/v1/identity/users").rows("data") else emptyList()
    }
    val rooms = readPage(wantsMention && roomMention, actions.version) {
        if (!roomMention || !wantsMention) emptyList() else session.page("/api/v1/messaging/channels").rows("data")
            .filter { it.text("type") != "dm" && it.text("systemChannelType").isBlank() && it.conversationLabel().isNotBlank() }
    }
    val guests = (members.value.orEmpty().map { it.optJSONObject("user") ?: it } + directory.value.orEmpty())
        .filter { it.optBoolean("guest") }.map { it.id }.toSet()
    val candidates = mentionTargets(members.value.orEmpty(), directory.value.orEmpty(), roomAgents,
        channel, session.route.user, copy("Personal Assistant"))
    fun insertMention(target: MentionTarget) {
        draft.text = draft.text.substring(0, mentionStart) + "@${target.insertion} "
        draft.mentions = (draft.mentions + target.pick())
            .distinctBy { Triple(it.text("type"), it.id, it.text("principalUserId")) }
        draft.save()
    }
    fun beginSend(asFile: Boolean = false) {
        if (held != null || actions.busy != null || audience != null) return
        val content = draft.attempt?.text("content") ?: draft.text.trim()
        val credential = ChatSecretScan.capture(content)
        if (credential != null) {
            held = credential
            draft.text = ""
            draft.attempt = null
            draft.save()
            return
        }
        if (draft.attempt == null && content.length > 4000 && !asFile) {
            oversized = true
            return
        }
        if (draft.attempt != null || content.isNotEmpty() || draft.files.isNotEmpty()) {
            actions.submitRecovering("send", copy::sendFailure) {
                val pending = draft.attempt
                if (pending != null) {
                    conversationDeliver(session, route, agent, agentHome, draft, state, pending)
                } else {
                    if (asFile) {
                        if (draft.files.size >= 10) throw PageFailure("TOO_MANY_FILES")
                        val file = uploadPastedText(session, context, content)
                        draft.files = draft.files + file
                        draft.text = "Shared file: " + file.text("filename").ifBlank { "pasted-text.txt" }
                        draft.mentions = emptyList()
                        draft.goal = false
                        draft.save()
                    }
                    val available = if (!asFile && needsDirectory && directory.value == null) {
                        val users = session.page("/api/v1/identity/users").rows("data")
                        mentionTargets(members.value.orEmpty(), users, roomAgents, channel, session.route.user, copy("Personal Assistant"))
                    } else candidates
                    val request = conversationAttempt(draft, route, channel, session.route.user, available)
                    session.route.nativeBrowserClientId?.let { request.put("nativeBrowserClientId", it) }
                    if (top) device?.let { request.put("kelpieDeviceId", it.id) }
                    if (resolveNew != null) {
                        val (channelId, threadId) = resolveNew()
                        request.put("targetChannelId", channelId).put("targetThreadId", threadId)
                    }
                    val check = if (resolveNew != null) null else conversationCheckAudience(session, route, request)
                    if (check != null) audience = check
                    else {
                        draft.attempt = request
                        draft.checkpoint()
                        conversationDeliver(session, route, agent, agentHome, draft, state, request)
                    }
                }
            }
        }
    }
    val send: () -> Unit = { beginSend() }
    held?.let { credential ->
        ConversationCredential(session, channel, credential, discard = {
            held = null
            draft.mentions = emptyList()
            draft.save()
        }, saved = { safe ->
            held = null
            draft.text = safe
            draft.goal = false
            draft.save()
            beginSend()
        })
    }
    NessieConfirm(oversized, copy("Send as a file?"), copy("Send as a file"), copy("Keep editing"),
        onConfirm = { oversized = false; beginSend(asFile = true) }, onDismiss = { oversized = false },
        message = copy("This message is longer than %lld characters. Send it as a text file instead?", 4000),
        destructive = false)
    val dictation = if (held == null && activeCall == null && draft.attempt == null && actions.busy == null && audience == null) {
        rememberDictationControl(session) { words ->
            draft.text = listOf(draft.text, words).filter(String::isNotBlank).joinToString(" ")
            draft.save()
        }
    } else null
    val posted = draft.attempt
    val waitingForCopies = posted?.optBoolean("sourcePosted") == true && posted.rows("copies").isNotEmpty()
    Row(verticalAlignment = Alignment.Bottom) {
        dictation?.action?.let { NessieIconButton(it.icon, it.label, it.onClick, enabled = it.enabled) }
        NessieComposer(
            draft.text, {
                if (draft.attempt == null && actions.busy == null && audience == null) {
                    draft.text = it
                    draft.save()
                }
            },
            placeholder ?: copy("Message"), send,
            modifier = Modifier.weight(1f),
            isBusy = held != null || actions.busy != null || dictation?.active == true,
            canSend = draft.attempt != null || draft.text.isNotBlank() || draft.files.isNotEmpty(),
            leading = NessieBarAction(NessieIconName.PlusCircle, copy("conversation.tools"), enabled = draft.attempt == null) {
                tools = true
            },
            accessory = {
                dictation?.let { DictationFeedback(it, copy) }
                if (waitingForCopies && !draft.sending) {
                    NessieErrorState(
                        copy("Posted here. Direct delivery is unconfirmed. Retry to finish sending without duplicating the post."),
                        layout = NessieStateLayout.Inline,
                    )
                } else actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
                if (top) device?.let { chosen ->
                    NessieChip(chosen.conversationLabel(), isSelected = true, onClick = { browser = true },
                        onRemove = if (draft.attempt == null) ({ device = null }) else null)
                }
                if (wantsMention && roomMention) {
                    if (rooms.failed) NessieErrorState(copy("Try again"), onRetry = actions::refresh,
                        layout = NessieStateLayout.Inline)
                    rooms.value.orEmpty().map { it.conversationLabel() }.filter { it.contains(mentionQuery, true) }
                        .take(8).forEach { name ->
                            NessieListRow("#$name", onClick = {
                                draft.text = draft.text.substring(0, mentionStart) + "#$name "
                                draft.save()
                            })
                        }
                }
                if (wantsMention && !roomMention) candidates.filter {
                    it.label.startsWith(mentionQuery, ignoreCase = true) || it.insertion.startsWith(mentionQuery, ignoreCase = true)
                }.take(5).forEach { target ->
                    NessieListRow(target.label, meta = when {
                        target.kind == "user" && target.id in guests -> copy("guest")
                        target.principal.isNotEmpty() -> "@${target.insertion}"
                        else -> null
                    }, onClick = { insertMention(target) })
                }
                draft.files.forEach { file ->
                    NessieListRow(file.text("filename"), accessory = NessieRowAccessory.Chevron, onClick = {
                        if (draft.attempt == null) actions.submit(file.id, copy("Try again")) {
                            session.exchange("/api/attachments/${segment(file.id)}", "DELETE")
                            draft.files = draft.files.filterNot { it.id == file.id }
                            draft.save()
                        }
                    })
                }
                if (draft.attempt != null && !draft.sending) {
                    NessieButton(copy("Try again"), send, enabled = actions.busy == null)
                    if (waitingForCopies) {
                        NessieButton(copy("Stop retrying direct messages"), {
                            actions.submit("stop-copies", copy("Try again")) {
                                if (posted === draft.attempt && !draft.sending) draft.settled()
                            }
                        }, enabled = actions.busy == null)
                    }
                }
            },
        )
    }
    if (computer && top && bound.isNotEmpty()) {
        ConversationComputer(session, route.thread, channel.text("projectId"), bound, safeChatDraft(draft.text)) { launched ->
            computer = false
            if (launched) {
                draft.text = ""
                draft.mentions = emptyList()
                draft.save()
                state.refresh++
            }
        }
    }
    if (browser && top) ConversationBrowser(session, route.thread, device?.id,
        choose = { device = it; browser = false }, close = { browser = false })
    if (recording) VoiceNoteSheet(session, draft) { recording = false }
    var emoji by remember(draft) { mutableStateOf(false) }
    if (emoji) ConversationEmojiPicker(copy, false, { emoji = false }, reaction = false) { glyph ->
        if (draft.attempt == null && actions.busy == null && audience == null) {
            draft.text += glyph
            draft.save()
        }
        emoji = false
    }
    NessieSheet(copy("conversation.tools"), tools, { tools = false }) {
        Column {
            NessieListRow(copy("conversation.attachFiles"), onClick = { tools = false; pickFiles.launch(arrayOf("*/*")) })
            NessieListRow(copy("Emoji"), leading = NessieRowLeading.Icon(NessieIconName.Smile),
                onClick = { tools = false; emoji = true })
            if (recipients == null && activeCall == null && draft.files.size < 10) NessieListRow(copy("Record voice message"),
                leading = NessieRowLeading.Icon(NessieIconName.Microphone), onClick = { tools = false; recording = true })
            NessieListRow(copy("Mention person or agent"), onClick = { trigger("@") })
            if (!plain) NessieListRow(copy("Mention channel"), onClick = { trigger("#") })
            if (top && bound.isNotEmpty()) NessieListRow(copy("Run on a computer"), onClick = {
                tools = false
                computer = true
            })
            if (top) NessieListRow(copy("Browser"), onClick = { tools = false; browser = true })
            if (route.root.isNotEmpty()) {
                NessieListRow(copy("conversation.alsoSendToChannel"), isSelected = draft.alsoSend, onClick = {
                    draft.alsoSend = !draft.alsoSend; draft.save()
                })
            }
            if (channel.optBoolean("adminOnlyPosting") && channel.text("visibility") == "public" && route.root.isEmpty()) {
                NessieListRow(copy("conversation.requireConfirmation"), isSelected = draft.confirmation, onClick = {
                    draft.confirmation = !draft.confirmation; draft.save()
                })
            }
            if (agent != null && !plain && route.root.isEmpty()) {
                NessieListRow(copy("conversation.goal"), isSelected = draft.goal, onClick = { draft.goal = !draft.goal; draft.save() })
            }
            if (workTools && !plain && route.thread.isNotEmpty()) {
                NessieListRow(copy("Research with DeepWater"), onClick = { tools = false; research = true })
            }
        }
    }
    audience?.let { pending ->
        val displayNames = candidates.filter { it.kind == "user" && it.id in pending.outside }.map { it.label }
        NessieSheet(copy("Message audience"), true, {
            if (actions.busy == null) audience = null
        }, subtitle = displayNames.joinToString().ifEmpty { null }) {
            actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
            if (pending.request.optBoolean("requiresConfirmation") ||
                channel.optBoolean("mandatoryAnnouncements") && channel.optBoolean("viewerCanConfigureAnnouncements")
            ) {
                NessieText(copy("This post also notifies the team as a channel announcement."))
            }
            val choices = buildList {
                if (pending.canInvite) add("invite" to "Add to channel and post")
                add("channel" to "Post in channel only")
                add("direct" to "Post and send a direct message")
            }
            choices.forEach { (choice, label) ->
                NessieButton(copy(label), {
                    actions.submit("audience", copy("conversation.couldNotSendMessage")) {
                        val resolved = conversationChooseAudience(session, route, pending, choice)
                        draft.attempt = resolved
                        draft.checkpoint()
                        audience = null
                        conversationDeliver(session, route, agent, agentHome, draft, state, resolved)
                    }
                }, enabled = actions.busy == null)
            }
        }
    }
    if (workTools && research) ConversationResearch(session, route, safeChatDraft(draft.text), { research = false }, actions)
}

private fun conversationAttempt(
    draft: ConversationDraft, route: ConversationRoute, channel: JSONObject, user: String,
    candidates: List<MentionTarget>,
): JSONObject {
    val body = JSONObject().put("content", draft.text.trim()).put("clientMessageId", UUID.randomUUID().toString())
    if (draft.files.isNotEmpty()) body.put("attachmentIds", JSONArray(draft.files.map { it.id }))
    addressMentions(body, draft.text, draft.mentions, candidates, user)
    if (route.root.isNotEmpty()) body.put("rootMessageId", route.root).put("alsoSendToChannel", draft.alsoSend)
    if (draft.goal) body.put("explicitGoalIntent", true)
    if (draft.confirmation && channel.optBoolean("adminOnlyPosting") && channel.text("visibility") == "public") {
        body.put("requiresConfirmation", true)
    }
    return body
}
