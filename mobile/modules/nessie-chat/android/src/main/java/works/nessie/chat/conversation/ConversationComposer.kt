package works.nessie.chat

import android.content.SharedPreferences
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject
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
    var address by mutableStateOf(NewMessageAddress.restore(saved))
        private set

    fun changeAddress(next: NewMessageAddress) {
        if (attempt != null || sending) return
        address = next
        save()
    }
    /** Words chosen elsewhere in the conversation, for the composer to send. */
    var requested by mutableStateOf(false)
    /** Agents a sent message named that are not in the room, asked about under the composer. Not saved. */
    var invites by mutableStateOf(emptyList<JSONObject>())

    // A held value lives in memory only. Do not include it in the recoverable draft.
    private fun snapshot() = JSONObject().put("content", if (ChatSecretScan.capture(text) == null) text else "")
            .put("files", JSONArray(files))
            .put("mentions", JSONArray(mentions)).put("alsoSend", alsoSend)
            .put("confirmation", confirmation).put("goal", goal).putOpt("attempt", attempt)
            .apply { if (address.entries.isNotEmpty()) put("address", address.stored()) }

    fun save() {
        if (!PersonStore.isHere(key.substringBefore('/'))) return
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
        address = NewMessageAddress()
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
        ConversationDraft(PersonStore.preferences(context, PersonPreferences.Messages),
            PersonStore.key(scope, PersonFiles.digest(destination)))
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
    /** The empty message box of a screen that calls the conversation something of its own. */
    placeholder: String? = null,
    actions: PageActions = rememberActions(),
) {
    val copy = session.copy
    val context = LocalContext.current
    // Set when this conversation is about a wireframe or an HTML file. The designer is sent no files.
    val design = remember(route.thread, route.root) { DocsDesignChats.context(route) }
    var held by remember(draft) { mutableStateOf<HeldCredential?>(null) }
    val pictures = rememberPictures(session)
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
    val uploads = rememberConversationUploads(draft)
    val pickFiles = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        uploads.add(session, context.contentResolver, draft, uris)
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
        channel, session.route.user, assistantName(copy, family))
    fun insertMention(target: MentionTarget) {
        val before = draft.text.substring(0, mentionStart)
        draft.text = before + "@${target.insertion} "
        val retained = draft.mentions.filter { before.contains("@" + it.text("name"), ignoreCase = true) }
        draft.mentions = (retained + target.pick())
            .distinctBy { Triple(it.text("type"), it.id, it.text("principalUserId")) }
        draft.save()
    }
    fun beginSend(asFile: Boolean = false) {
        if (held != null || actions.busy != null || audience != null || uploads.uploading) return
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
                        mentionTargets(members.value.orEmpty(), users, roomAgents, channel, session.route.user,
                            assistantName(copy, family))
                    } else candidates
                    val request = conversationAttempt(draft, route, channel, session.route.user, available, design)
                    session.route.nativeBrowserClientId?.let { request.put("nativeBrowserClientId", it) }
                    if (top) device?.let { request.put("kelpieDeviceId", it.id) }
                    if (resolveNew != null) {
                        val (channelId, threadId) = resolveNew()
                        request.put("targetChannelId", channelId).put("targetThreadId", threadId)
                    }
                    val canInvite = resolveNew == null && channel.text("type") == "standard" &&
                        channel.text("systemChannelType").isBlank()
                    val check = if (canInvite) conversationCheckAudience(session, route, request) else null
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
    val arrival = remember { FocusRequester() }
    val destination = route.root.ifEmpty { route.thread }
    LaunchedEffect(destination) {
        if (ConversationArrival.take(destination)) {
            // After the screen has settled, which would otherwise take the keyboard back.
            delay(600)
            arrival.requestFocus()
        }
    }
    LaunchedEffect(draft.requested) {
        if (draft.requested) {
            draft.requested = false
            beginSend()
        }
    }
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
    ConversationOversize(
        copy, oversized, { oversized = false }, asFile = if (design == null) ({ beginSend(asFile = true) }) else null,
    ) {
        draft.text = draft.text.trim().take(4000)
        draft.save()
    }
    val dictation = if (held == null && activeCall == null && draft.attempt == null && actions.busy == null && audience == null) {
        rememberDictationControl(session) { words ->
            draft.text = listOf(draft.text, words).filter(String::isNotBlank).joinToString(" ")
            draft.save()
        }
    } else null
    val posted = draft.attempt
    val waitingForCopies = posted?.optBoolean("sourcePosted") == true && posted.rows("copies").isNotEmpty()
    ConversationAgentInvites(session, route, channel, draft)
    if (!plain && !agentHome) ConversationLeases(session, route.thread, route.root, agents, state.leases)
    if (design != null) NessiePageMargin {
        NessieText(design.privacy(copy), role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
    }
    Row(verticalAlignment = Alignment.Bottom) {
        dictation?.cancel?.let { NessieIconButton(it.icon, it.label, it.onClick) }
        dictation?.action?.let { NessieIconButton(it.icon, it.label, it.onClick, enabled = it.enabled) }
        NessieComposer(
            draft.text, {
                if (draft.attempt == null && actions.busy == null && audience == null) {
                    draft.text = it
                    draft.save()
                }
            },
            (if (agentHome) null else
                steeringReach(state.runs.values, route.root, state.soleAgent, session.route.user)).let { reach ->
                placeholder?.takeIf { reach == null && route.root.isEmpty() }
                    ?: steeringPlaceholder(session, route, agents, reach)
            }, send,
            modifier = Modifier.weight(1f).focusRequester(arrival),
            isBusy = held != null || actions.busy != null || dictation?.active == true,
            canSend = draft.attempt != null ||
                !uploads.uploading && (draft.text.isNotBlank() || draft.files.isNotEmpty()),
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
                    key(target.key) {
                        val record = if (target.kind == "agent") agents.firstOrNull { it.id == target.id }
                        else (directory.value.orEmpty() + members.value.orEmpty()).firstOrNull {
                            it.text("userId").ifBlank { (it.optJSONObject("user") ?: it).id } == target.id
                        }?.let { it.optJSONObject("user") ?: it }
                        ConversationMentionRow(
                            session, pictures, target, record,
                            guest = target.kind == "user" && target.id in guests,
                        ) { insertMention(target) }
                    }
                }
                ConversationDraftFiles(session, draft, uploads)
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
            // A file pasted or sent by the keyboard goes the way a picked one goes, with the same limits.
            onReceiveContent = { files ->
                if (draft.attempt == null && actions.busy == null && audience == null && design == null) {
                    uploads.add(session, context.contentResolver, draft, files)
                }
            },
        )
    }
    if (computer && top && bound.isNotEmpty()) {
        ConversationComputer(session, route.thread, channel.text("projectId"), bound, safeChatDraft(draft.text),
            state.leases) { launched ->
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
            if (design == null) NessieListRow(copy("conversation.attachFiles"),
                leading = NessieRowLeading.Icon(NessieIconName.Paperclip), onClick = {
                tools = false
                pickFiles.launch(arrayOf("*/*"))
            })
            NessieListRow(copy("Emoji"), leading = NessieRowLeading.Icon(NessieIconName.Smile),
                onClick = { tools = false; emoji = true })
            val room = design == null && draft.files.size + uploads.rows.size < 10
            if (recipients == null && activeCall == null && room) NessieListRow(copy("Record voice message"),
                leading = NessieRowLeading.Icon(NessieIconName.Microphone), onClick = { tools = false; recording = true })
            NessieListRow(copy("Mention person or agent"), leading = NessieRowLeading.Icon(NessieIconName.Person),
                onClick = { trigger("@") })
            if (!plain) NessieListRow(copy("Mention channel"), leading = NessieRowLeading.Icon(NessieIconName.Channel),
                onClick = { trigger("#") })
            if (top && bound.isNotEmpty()) NessieListRow(copy("Run on a computer"),
                leading = NessieRowLeading.Icon(NessieIconName.Terminal), onClick = {
                tools = false
                computer = true
            })
            if (top) NessieListRow(copy("Browser"), leading = NessieRowLeading.Icon(NessieIconName.Globe),
                onClick = { tools = false; browser = true })
            if (route.root.isNotEmpty()) {
                NessieListRow(copy("conversation.alsoSendToChannel"),
                    leading = NessieRowLeading.Icon(NessieIconName.Announcements), isSelected = draft.alsoSend, onClick = {
                    draft.alsoSend = !draft.alsoSend; draft.save()
                })
            }
            if (channel.optBoolean("adminOnlyPosting") && channel.text("visibility") == "public" && route.root.isEmpty()) {
                NessieListRow(copy("conversation.requireConfirmation"),
                    leading = NessieRowLeading.Icon(NessieIconName.ShieldCheck), isSelected = draft.confirmation, onClick = {
                    draft.confirmation = !draft.confirmation; draft.save()
                })
            }
            if (agent != null && !plain && route.root.isEmpty()) {
                NessieListRow(copy("conversation.goal"), leading = NessieRowLeading.Icon(NessieIconName.Target),
                    isSelected = draft.goal, onClick = { draft.goal = !draft.goal; draft.save() })
            }
            if (workTools && !plain && route.thread.isNotEmpty()) {
                NessieListRow(copy("Research with DeepWater"), leading = NessieRowLeading.Icon(NessieIconName.Search),
                    onClick = { tools = false; research = true })
            }
        }
    }
    audience?.let { pending ->
        ConversationAudienceSheet(
            session, channel, pending, actions,
            names = candidates.filter { it.kind == "user" && it.id in pending.outside }.map { it.label },
            close = { audience = null },
        ) { choice ->
            actions.submitRecovering("audience", { error ->
                if (error is MentionAddFailure) {
                    audience = error.remaining
                    copy("The message has not been posted. Still to add: %@. Choose Add to channel and post to retry.",
                        android.icu.text.ListFormatter.getInstance(copy.locale).format(
                            candidates.filter { it.kind == "user" && it.id in error.remaining.outside }.map { it.label }))
                } else copy("conversation.couldNotSendMessage")
            }) {
                val resolved = conversationChooseAudience(session, route, pending, choice)
                draft.attempt = resolved
                draft.checkpoint()
                audience = null
                conversationDeliver(session, route, agent, agentHome, draft, state, resolved)
            }
        }
    }
    if (workTools && research) ConversationResearch(session, route, safeChatDraft(draft.text), { research = false }, actions)
}

private fun conversationAttempt(
    draft: ConversationDraft, route: ConversationRoute, channel: JSONObject, user: String,
    candidates: List<MentionTarget>, design: DocsDesignContext?,
): JSONObject {
    val body = JSONObject().put("content", draft.text.trim()).put("clientMessageId", UUID.randomUUID().toString())
    if (draft.files.isNotEmpty()) body.put("attachmentIds", JSONArray(draft.files.map { it.id }))
    val address = draft.address.takeIf { it.entries.isNotEmpty() }
    addressMentions(body, draft.text, draft.mentions, candidates, user, address)
    if (route.root.isNotEmpty()) body.put("rootMessageId", route.root).put("alsoSendToChannel", draft.alsoSend)
    if (draft.goal) body.put("explicitGoalIntent", true)
    if (design != null) body.put("wireframeContext", design.body())
    if (draft.confirmation && channel.optBoolean("adminOnlyPosting") && channel.text("visibility") == "public") {
        body.put("requiresConfirmation", true)
    }
    return body
}
