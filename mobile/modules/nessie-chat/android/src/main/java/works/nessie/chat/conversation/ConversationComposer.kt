package works.nessie.chat

import android.content.SharedPreferences
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Column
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

    private fun snapshot() = JSONObject().put("content", text).put("files", JSONArray(files))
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

internal suspend fun conversationCreateThread(session: PageSession, channel: String, agent: String): String {
    val result = session.post("/api/v1/agents/${segment(agent)}/conversations", JSONObject().put("channelId", channel))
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
    recipients: List<JSONObject>? = null,
    resolveNew: (suspend () -> Pair<String, String>)? = null,
) {
    val copy = session.copy
    val context = LocalContext.current
    val actions = rememberActions()
    var tools by remember { mutableStateOf(false) }
    val activeCall by AgentCalls.current.collectAsState()
    var recording by remember { mutableStateOf(false) }
    var research by remember { mutableStateOf(false) }
    val members = readPage(route.channelApi to recipients, actions.version) {
        recipients ?: session.page("${route.channelApi}/members").rows("data")
    }
    val pickFiles = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        if (uris.isNotEmpty() && draft.attempt == null) actions.submit("files", copy("Could not read the selected file.")) {
            for (uri in uris) {
                val resolver = context.contentResolver
                val local = withContext(Dispatchers.IO) {
                    val name = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
                        if (it.moveToFirst()) it.getString(0) else null
                    } ?: copy("Files")
                    name to (resolver.getType(uri) ?: "application/octet-stream")
                }
                val uploaded = session.upload(uri.toString(), local.first, local.second)
                if (uploaded.id.isEmpty()) throw PageFailure("ATTACHMENT_UNAVAILABLE")
                if (uploaded.text("filename").isEmpty()) uploaded.put("filename", local.first)
                draft.files = draft.files + uploaded
                draft.save()
            }
        }
    }
    var audience by remember(route) { mutableStateOf<ConversationAudience?>(null) }
    val send: () -> Unit = {
        if (draft.attempt != null || draft.text.isNotBlank() || draft.files.isNotEmpty()) {
            actions.submit("send", copy("conversation.couldNotSendMessage")) {
                val pending = draft.attempt
                if (pending != null) {
                    conversationDeliver(session, route, agent, agentHome, draft, state, pending)
                } else {
                    val request = conversationAttempt(draft, route, channel, session.route.user)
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
    val mentionStart = draft.text.lastIndexOf('@')
    val mentionQuery = if (mentionStart >= 0) draft.text.substring(mentionStart + 1) else ""
    val wantsMention = draft.attempt == null && actions.busy == null && audience == null && mentionStart >= 0 && mentionQuery.none { it.isWhitespace() } &&
        (mentionStart == 0 || draft.text[mentionStart - 1].isWhitespace())
    val roomAgents = agents.filter {
        (!family || it.text("agentKind") == "personal_assistant" || !it.optBoolean("systemManaged")) &&
            (recipients != null || it.id == agent?.id || it.conversationServes(route.channel))
    }
    val directory = readPage(route.channel to (wantsMention || audience != null), actions.version) {
        if (recipients != null || (!wantsMention && audience == null)) emptyList() else session.page("/api/v1/identity/users").rows("data")
    }
    val people = directory.value.orEmpty().map { Triple("user", it.id, it.conversationLabel()) }
    val candidates = (members.value.orEmpty().map {
        val user = it.optJSONObject("user") ?: it
        Triple("user", it.text("userId").ifEmpty { user.id }, user.conversationLabel())
    } + people + roomAgents.map { Triple("agent", it.id, it.conversationLabel()) }).distinctBy { it.first to it.second }
    val insertMention = { type: String, id: String, name: String ->
        draft.text = draft.text.substring(0, mentionStart) + "@$name "
        draft.mentions = (draft.mentions + JSONObject().put("type", type).put("id", id).put("name", name))
            .distinctBy { it.text("type") to it.text("id") }
        draft.save()
    }
    NessieComposer(
        draft.text, {
            if (draft.attempt == null && actions.busy == null && audience == null) {
                draft.text = it
                draft.save()
            }
        },
        copy("Message"), send,
        isBusy = actions.busy != null,
        canSend = draft.attempt != null || draft.text.isNotBlank() || draft.files.isNotEmpty(),
        leading = NessieBarAction(NessieIconName.PlusCircle, copy("conversation.tools"), enabled = draft.attempt == null) {
            tools = true
        },
        accessory = {
            actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
            if (activeCall == null && draft.attempt == null && actions.busy == null) {
                ChatDictationAction(session) { words ->
                    draft.text = listOf(draft.text, words).filter { it.isNotBlank() }.joinToString(" ")
                    draft.save()
                }
            }
            if (wantsMention) candidates.filter { (_, id, name) ->
                id.isNotEmpty() && name.isNotEmpty() && name.startsWith(mentionQuery, ignoreCase = true)
            }.take(5).forEach { (type, id, name) ->
                NessieListRow(name, onClick = { insertMention(type, id, name) })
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
            }
        },
    )
    if (recording) VoiceNoteSheet(session, draft) { recording = false }
    NessieSheet(copy("conversation.tools"), tools, { tools = false }) {
        Column {
            NessieListRow(copy("conversation.attachFiles"), onClick = { tools = false; pickFiles.launch(arrayOf("*/*")) })
            if (recipients == null && activeCall == null) NessieListRow(copy("Record voice message"),
                leading = NessieRowLeading.Icon(NessieIconName.Microphone), onClick = { tools = false; recording = true })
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
            if (agent != null && !family) {
                NessieListRow(copy("conversation.goal"), isSelected = draft.goal, onClick = { draft.goal = !draft.goal; draft.save() })
                NessieListRow(copy("Research"), onClick = { tools = false; research = true })
            }
        }
    }
    audience?.let { pending ->
        val displayNames = candidates.filter { it.first == "user" && it.second in pending.outside }.map { it.third }
        NessieSheet(copy("Message audience"), true, {
            if (actions.busy == null) audience = null
        }, subtitle = displayNames.joinToString().ifEmpty { null }) {
            actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
            val choices = buildList {
                if (pending.canInvite) add("invite" to "Add to channel and post")
                add("channel" to "Post in channel only")
                if (!pending.request.optBoolean("requiresConfirmation")) {
                    add("direct" to "Post and send a direct message")
                }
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
    if (research) ConversationResearch(session, route, draft.text, { research = false }, actions)
}

private fun conversationAttempt(
    draft: ConversationDraft, route: ConversationRoute, channel: JSONObject, user: String,
): JSONObject {
    val body = JSONObject().put("content", draft.text.trim()).put("clientMessageId", UUID.randomUUID().toString())
    if (draft.files.isNotEmpty()) body.put("attachmentIds", JSONArray(draft.files.map { it.id }))
    val mentions = draft.mentions.filter { conversationContainsMention(draft.text, it.text("name")) }
    val agents = mentions.filter { it.text("type") == "agent" }
    if (agents.isNotEmpty()) body.put("agentMentions", JSONArray(agents.map {
        JSONObject().put("type", "agent").put("agentId", it.id)
    }))
    val users = mentions.filter { it.text("type") == "user" && it.id != user }
    if (users.isNotEmpty()) body.put("channelMentionUserIds", JSONArray(users.map { it.id }))
    if (route.root.isNotEmpty()) body.put("rootMessageId", route.root).put("alsoSendToChannel", draft.alsoSend)
    if (draft.goal) body.put("explicitGoalIntent", true)
    if (draft.confirmation && channel.optBoolean("adminOnlyPosting") && channel.text("visibility") == "public") {
        body.put("requiresConfirmation", true)
    }
    return body
}
