package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import org.json.JSONException
import org.json.JSONObject
import works.nessie.ui.*

internal data class AdminAgentMessage(val mine: Boolean, val words: String)

/** What the assistant is told about the page it helps with. */
internal class AdminAgentPageContext(val title: String, val detail: String, val actions: List<String>) {
    val wire: Map<String, Any?> get() = mapOf("title" to title, "description" to detail, "actions" to actions)

    companion object {
        fun about(session: AdminSession, section: AdminAgentSection) = AdminAgentPageContext(
            session.adminText("agentPage.assistant.tabTitle", "tab" to section.title(session)),
            section.context(session),
            listOf(
                session.adminText("agentPage.assistant.actions.settings"),
                session.adminText("agentPage.assistant.actions.instructions"),
                session.adminText("agentPage.assistant.actions.access"),
            ),
        )

        fun newAgent(session: AdminSession) = AdminAgentPageContext(
            session.adminText("agentPage.assistant.newTitle"),
            session.adminText("agentPage.assistant.newDescription"),
            listOf(
                session.adminText("agentPage.assistant.actions.createSettings"),
                session.adminText("agentPage.assistant.actions.createInstructions"),
                session.adminText("agentPage.assistant.actions.createAccess"),
            ),
        )
    }
}

/** The conversation that fills in an agent's form while a person describes what they want. */
internal class AdminAgentAssistant(private val form: AdminAgentForm, private val scope: CoroutineScope) {
    private val session = form.session
    private val subject = form.agent?.id ?: ("new " + session.viewer.teamId)
    private var stream: Job? = null
    private var said by mutableStateOf(kept[subject].orEmpty())
    var messages: List<AdminAgentMessage>
        get() = said
        private set(value) {
            said = value
            kept[subject] = value
        }
    var input by mutableStateOf("")
    var streaming by mutableStateOf(false)
        private set
    var thinking by mutableStateOf(false)
        private set
    var status by mutableStateOf("")
        private set
    var failed by mutableStateOf(false)
        private set
    var outOfCredits by mutableStateOf(false)
        private set

    fun send(context: AdminAgentPageContext, reveal: (String) -> Unit) {
        val words = input.trim()
        if (words.isEmpty() || streaming) return
        // The first words about a new agent set all of it up at once.
        val first = form.agent == null && messages.isEmpty()
        input = ""
        failed = false
        outOfCredits = false
        messages = messages + AdminAgentMessage(true, words)
        streaming = true
        thinking = true
        val body = body(context, first)
        stream = scope.launch {
            try {
                session.page.events("/api/v1/agents/designer/chat", body = body).collect { event ->
                    val data = try {
                        JSONObject(event.data)
                    } catch (_: JSONException) {
                        return@collect
                    }
                    take(event.name, data, reveal)
                }
            } catch (gone: CancellationException) {
                throw gone
            } catch (error: Exception) {
                refuse(error.agentCode)
            }
            settle()
        }
    }

    fun stop() {
        stream?.cancel()
        settle()
    }

    fun clear() {
        stop()
        messages = emptyList()
        failed = false
        outOfCredits = false
    }

    private fun settle() {
        streaming = false
        thinking = false
        status = ""
        messages = messages.filter { it.words.isNotBlank() }
    }

    private fun refuse(code: String) {
        failed = true
        outOfCredits = code == "CREDITS_EXHAUSTED"
        thinking = false
        status = ""
    }

    private fun body(context: AdminAgentPageContext, first: Boolean): JSONObject {
        val levels = form.levels.map { it.option }
        val models = if (first && levels.isNotEmpty()) levels else form.rows.filter { !it.disabled }
        val body = agentBody(
            "messages" to messages.map { wire(it) }, "formState" to formState,
            "availableModels" to models.map { it.wire }, "pageContext" to context.wire,
        )
        if (first) body.put("quickSetup", true)
        return body
    }

    private fun wire(message: AdminAgentMessage): Map<String, Any?> =
        mapOf("role" to if (message.mine) "user" else "assistant", "content" to message.words)

    private val formState: Map<String, Any?>
        get() = form.draft.let {
            mapOf(
                "name" to it.name, "role" to it.role, "systemPrompt" to it.instructions,
                "provider" to it.model.provider, "model" to it.model.model, "tools" to it.tools + form.proposedTools,
            )
        }

    private fun take(event: String, data: JSONObject, reveal: (String) -> Unit) {
        when (event) {
            "text.delta" -> {
                val last = messages.lastOrNull()?.takeIf { !it.mine }
                val before = if (last == null) messages else messages.dropLast(1)
                messages = before + AdminAgentMessage(false, last?.words.orEmpty() + data.text("content"))
                thinking = false
                status = ""
            }
            "reasoning.delta" -> thinking = true
            "status" -> {
                status = data.text("message")
                thinking = true
            }
            "error" -> refuse(data.text("code"))
            "tool_call.start" -> reveal(data.text("name"))
            "tool_call.done" -> form.save.take(data.text("name"), data.obj("args"))
        }
    }

    /** Carries the draft and what was said into the person's own conversation with the assistant. */
    suspend fun continueInChat() {
        val all = messages.filter { it.words.isNotBlank() }
        val carried = if (all.size > CARRIED) all.take(1) + all.takeLast(CARRIED - 1) else all
        val body = agentBody(
            "formState" to formState,
            "messages" to carried.map { wire(it.copy(words = it.words.take(LONGEST_MESSAGE))) },
        )
        if (form.agent != null) body.put("editingAgentId", form.agent.id)
        val answer = session.post("/api/v1/agents/designer/continue-in-chat", body)
        session.open("/channels/" + segment(answer.text("channelId")))
    }

    companion object {
        private const val CARRIED = 20
        private const val LONGEST_MESSAGE = 8000

        /** Conversations nobody finished, kept while people look at something else. */
        private val kept = mutableMapOf<String, List<AdminAgentMessage>>()
    }
}

private fun introduction(session: AdminSession, context: AdminAgentPageContext, guided: Boolean): String {
    if (guided) {
        return session.adminText("agents.designer.chat.guidedIntro") + "\n\n" +
            session.adminText("agents.designer.chat.guidedDetails")
    }
    val page = session.adminText(
        "agents.designer.chat.pageIntro", "title" to context.title, "description" to context.detail,
    )
    val help = if (context.actions.isEmpty()) session.adminText("agents.designer.chat.pageExplain")
    else session.adminText(
        "agents.designer.chat.pageAction", "action" to session.agentWords.list(context.actions),
    )
    return page + "\n\n" + help
}

/** The assistant's conversation, for a sheet over an agent's page or the first half of making one. */
@Composable
internal fun AdminAgentAssistantChat(
    session: AdminSession,
    assistant: AdminAgentAssistant,
    context: AdminAgentPageContext,
    /** Making an agent, where the assistant speaks first about that. */
    guided: Boolean = false,
    configure: (() -> Unit)? = null,
    reveal: (String) -> Unit = {},
) {
    val actions = rememberAdminAgentActions(session)
    val name = session.adminText("agents.designer.chat.name")
    val person = session.viewer.displayName.ifEmpty { session.adminText("common.unknownUser") }
    ChatRow(session, name, introduction(session, context, guided), mine = false)
    assistant.messages.forEachIndexed { index, message ->
        key(index) {
            if (message.words.isNotEmpty()) {
                ChatRow(session, if (message.mine) person else name, message.words, message.mine)
            }
        }
    }
    if (assistant.thinking) {
        NessieSpinner(label = assistant.status.ifEmpty { session.adminText("common.loading") })
    }
    if (assistant.outOfCredits) AdminAgentCredits(session)
    if (assistant.failed) {
        if (!assistant.outOfCredits) {
            AdminAgentNote(session.adminText("agents.designer.chatFailed"), tone = NessieTone.Danger)
        }
        if (configure != null) {
            AdminAgentButton(session.adminText("agents.designer.configureManually"), onClick = configure)
        }
    }
    AdminAgentProblem(actions)
    NessiePageMargin {
        NessieComposer(
            assistant.input, { assistant.input = it }, session.adminText("agents.designer.chat.placeholder"),
            onSend = { assistant.send(context, reveal) }, isBusy = assistant.streaming,
        )
    }
    if (assistant.streaming) {
        AdminAgentButton(session.adminText("agents.designer.chat.stop"), icon = NessieIconName.Stop) {
            assistant.stop()
        }
    } else if (!guided) {
        val opening = actions.busy != null
        AdminAgentButton(
            if (opening) session.adminText("agents.designer.chat.opening")
            else session.adminText("agents.designer.chat.continue"),
            icon = NessieIconName.Message, busy = opening,
        ) {
            actions.run("continue", session.adminText("agentPage.assistant.continueFailedBody")) {
                assistant.continueInChat()
            }
        }
    }
}

@Composable
private fun ChatRow(session: AdminSession, author: String, words: String, mine: Boolean) {
    NessieMessageRow(
        author, "",
        avatar = {
            NessieAvatar(
                author, icon = if (mine) null else NessieIconName.Sparkles, size = NessieAvatarSize.Sm,
            )
        },
    ) { TranscriptText(session.page, words) }
}

/** Who can put money in when the team has run out of it. */
@Composable
internal fun AdminAgentCredits(session: AdminSession) {
    AdminAgentNote(session.adminText("billing.recovery.creditsExhausted"), tone = NessieTone.Warning)
    AdminAgentLoad(
        session, "/api/v1/billing-platform/billing/capability", poll = 30,
        failure = session.adminText("billing.recovery.unavailable"),
    ) { answer ->
        if (answer.obj("data").optBoolean("canManageBilling")) {
            AdminAgentButton(session.adminText("billing.recovery.manage"), icon = NessieIconName.Credits) {
                session.open("/admin/billing")
            }
        } else {
            AdminAgentLine(session.adminText("billing.recovery.member"))
        }
    }
}
