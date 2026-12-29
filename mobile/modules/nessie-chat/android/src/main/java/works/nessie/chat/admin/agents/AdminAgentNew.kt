package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/** The way into a one-to-one conversation with an agent. */
internal suspend fun openAdminAgent(agent: AdminAgentRecord, session: AdminSession) {
    val channel = agent.home.ifEmpty {
        val body = agentBody("agentIds" to listOf(agent.id), "userIds" to emptyList<String>())
        session.post("/api/v1/messaging/channels/conversations", body).id
    }
    session.open("/channels/" + segment(channel))
}

private enum class NewAgentMode { Create, Configure }

/** Making an agent, by describing it or by setting every option. */
@Composable
internal fun AdminAgentNew(session: AdminSession) {
    val scope = rememberCoroutineScope()
    val actions = rememberAdminAgentActions(session)
    val form = remember(session.viewer.teamId) { AdminAgentForm(session) }
    val assistant = remember(form) { AdminAgentAssistant(form, scope) }
    var made by remember(form) { mutableStateOf<JSONObject?>(null) }
    var picture by remember(form) { mutableStateOf("") }
    var mode by remember(form) {
        val advanced = session.viewer.raw.obj("user").obj("preferences").text("agentSetupMode") == "advanced"
        val configure = when (session.query["mode"]) {
            "create" -> false
            "configure" -> true
            else -> advanced
        }
        mutableStateOf(if (configure) NewAgentMode.Configure else NewAgentMode.Create)
    }
    LaunchedEffect(form) {
        coroutineScope {
            launch { form.loadModels() }
            launch { form.loadTools() }
        }
    }
    LaunchedEffect(form, form.draft.shared, form.privateModelRetry) { form.loadOwned() }

    fun choose(next: NewAgentMode) {
        if (next == mode) return
        mode = next
        val kept = if (next == NewAgentMode.Configure) "advanced" else "simple"
        scope.launch {
            try {
                session.patch("/api/auth/me/preferences", agentBody("agentSetupMode" to kept))
            } catch (gone: CancellationException) {
                throw gone
            } catch (_: Exception) {
                // The page works all the same; the next new agent starts the way this one did.
            }
        }
    }

    val agent = made
    AdminScreen(session.page, agent?.text("name") ?: session.adminText("agentPage.create.newAgent")) {
        if (agent != null) {
            Opening(session, agent, actions)
        } else {
            NessiePageMargin {
                NessieSegmentedControl(
                    session.adminText("agentSetup.newAgent.ariaLabel"), mode, { choose(it) },
                    listOf(
                        NessieOption(NewAgentMode.Create, session.adminText("agentSetup.newAgent.create")),
                        NessieOption(NewAgentMode.Configure, session.adminText("agentSetup.newAgent.advanced")),
                    ),
                )
            }
            if (mode == NewAgentMode.Create) {
                val configure = { choose(NewAgentMode.Configure) }
                AdminAgentAssistantChat(
                    session, assistant, AdminAgentPageContext.newAgent(session), guided = true, configure = configure,
                )
                Summary(form, picture, configure)
            } else {
                Configuration(form, actions, picture) { picture = it }
            }
            Creating(form, actions, picture) {
                assistant.clear()
                form.forgetKept()
                made = it
            }
            if (form.draft.started || assistant.messages.isNotEmpty() || picture.isNotEmpty()) {
                AdminAgentButton(session.adminText("agentSetup.draft.startOver"), enabled = actions.busy == null) {
                    assistant.clear()
                    form.startOver()
                    picture = ""
                    actions.clear()
                }
            }
        }
    }
}

@Composable
private fun Creating(
    form: AdminAgentForm, actions: AdminAgentActions, picture: String, created: (JSONObject) -> Unit,
) {
    val session = form.session
    val scope = rememberCoroutineScope()
    val blocker = form.blocker
    val creating = actions.busy == "create"
    AdminAgentProblem(actions, only = "create")
    val problem = form.toolProblem
    if (form.waitingForTools && problem != null) {
        NessieErrorState(problem, layout = NessieStateLayout.Inline, onRetry = { scope.launch { form.loadTools() } })
    } else if (blocker != null) AdminAgentLine(blocker)
    AdminAgentButton(
        if (creating) session.adminText("agentPage.create.creating")
        else session.adminText("agentPage.create.createAgent"),
        variant = NessieButtonVariant.Primary, busy = creating, enabled = blocker == null && actions.busy == null,
    ) {
        form.body(picture)?.let { body ->
            actions.run("create", session.adminText("agentPage.errors.createFailed")) {
                created(session.post("/api/v1/agents", body))
            }
        }
    }
}

/** A new agent starts in its conversation. When that cannot be opened, the agent is there all the same. */
@Composable
private fun Opening(session: AdminSession, agent: JSONObject, actions: AdminAgentActions) {
    val name = agent.text("name")
    var attempt by remember { mutableIntStateOf(0) }
    LaunchedEffect(attempt) {
        try {
            openAdminAgent(AdminAgentRecord(agent), session)
        } catch (gone: CancellationException) {
            throw gone
        } catch (_: Exception) {
            val words = session.adminText(
                "agentPage.create.conversationFailed", "name" to name,
                "action" to session.adminText("agentPage.header.openConversation"),
            )
            actions.fail("conversation", words)
        }
    }
    if (actions.failed != "conversation") {
        NessieSpinner(label = session.adminText("agentPage.create.openingConversation", "name" to name))
        return
    }
    AdminAgentProblem(actions)
    AdminAgentButton(
        session.adminText("agentPage.header.openConversation"), variant = NessieButtonVariant.Primary,
    ) {
        actions.clear()
        attempt++
    }
}

private fun shownName(form: AdminAgentForm): String =
    form.draft.name.trim().ifEmpty { form.session.adminText("agentSetup.draft.untitled") }

/** The plain ways to look at the public web, which one switch turns on together. */
private fun webTools(form: AdminAgentForm): List<AdminAgentTool> =
    form.toolCatalog?.groups.orEmpty().firstOrNull { it.id == "web" }?.tools.orEmpty()
        .filter { it.builtIn && !it.allowMode && !it.locked }

private fun webOn(form: AdminAgentForm): Int =
    webTools(form).count { AdminAgentToolPolicy.isOn(it, form.draft.tools) }

@Composable
private fun Summary(form: AdminAgentForm, picture: String, configure: () -> Unit) {
    val session = form.session
    val title = session.adminText("agentSetup.draft.title")
    if (!form.draft.started) {
        NessieSectionHeader(title)
        AdminAgentLine(session.adminText("agentSetup.draft.empty"))
        return
    }
    val web = when {
        webTools(form).isEmpty() -> null
        webOn(form) > 0 -> session.adminText("agentSetup.draft.webOn")
        else -> session.adminText("agentSetup.draft.webOff")
    }
    val seen = if (form.draft.shared) session.adminText("agentSetup.draft.shared")
    else session.adminText("agentSetup.draft.private")
    NessieSection(title = title) {
        AdminAgentRow(
            session, shownName(form), attachment = picture,
            subtitle = agentJoined(form.draft.role.trim(), form.selected?.name, web, seen, separator = "\n"),
            subtitleLines = 6, onClick = configure,
        )
    }
    AdminAgentButton(
        session.adminText("agentSetup.draft.edit"), icon = NessieIconName.Pencil, onClick = configure,
    )
}

@Composable
private fun Configuration(
    form: AdminAgentForm, actions: AdminAgentActions, picture: String, onPicture: (String) -> Unit,
) {
    val session = form.session
    var choosing by remember { mutableStateOf(false) }
    var more by remember { mutableStateOf(false) }
    NessieSectionHeader(session.adminText("agentSetup.advancedForm.identity"))
    Picture(form, actions, picture, onPicture)
    AdminAgentIdentityFields(form)
    NessieSectionHeader(session.adminText("agentSetup.advancedForm.behaviour"))
    AdminAgentBehaviourFields(form)
    NessieSectionHeader(session.adminText("agentSetup.advancedForm.model"))
    AdminAgentModelFields(
        form, choosing = choosing, onChoosing = { choosing = it }, more = more, onMore = { more = it },
    )
    Access(form)
}

@Composable
private fun Picture(
    form: AdminAgentForm, actions: AdminAgentActions, picture: String, onPicture: (String) -> Unit,
) {
    val session = form.session
    val context = LocalContext.current
    val name = shownName(form)
    val free = actions.busy == null
    val pick = rememberAdminAgentPhoto(
        session, name, saving = actions.busy == "picture", problem = actions.problem,
        unreadable = { actions.fail("picture", session.adminText("agents.avatar.chooseImage")) },
    ) { chosen, done ->
        actions.run("picture", session.adminText("agents.avatar.uploadFailed")) {
            onPicture(adminAgentUpload(session, context, chosen))
            done()
        }
    }
    NessieSection {
        AdminAgentRow(
            session, name, attachment = picture, subtitle = session.adminText("agents.avatar.draftHint"),
            subtitleLines = 6, accessory = null,
        )
        NessieListRow(
            if (picture.isEmpty()) session.adminText("agents.avatar.uploadAvatar")
            else session.adminText("agents.avatar.replace"),
            leading = NessieRowLeading.Icon(NessieIconName.Upload), onClick = pick.takeIf { free },
        )
        if (picture.isNotEmpty()) NessieListRow(
            session.adminText("agents.avatar.removeImage"),
            leading = NessieRowLeading.Icon(NessieIconName.Trash), destructive = true,
            onClick = if (free) ({ onPicture("") }) else null,
        )
    }
    AdminAgentProblem(actions, only = "picture")
}

@Composable
private fun Access(form: AdminAgentForm) {
    val session = form.session
    var tools by remember { mutableStateOf(false) }
    val web = webTools(form)
    val on = webOn(form)
    NessieSection(title = session.adminText("agentSetup.advancedForm.access")) {
        if (web.isNotEmpty()) NessieSwitchRow(
            session.adminText("agentSetup.web.label"), on == web.size,
            { next -> for (tool in web) form.save.toggle(tool.key, next) },
            detail = if (on == 0 || on == web.size) null else session.adminText(
                "agents.designer.tools.enabledCount", "enabled" to on, "total" to web.size,
            ),
        )
        NessieSwitchRow(
            session.adminText("agentSetup.advancedForm.shared"), form.draft.shared,
            { form.draft = form.draft.copy(shared = it) },
            detail = session.adminText("agentSetup.advancedForm.sharedHelp"),
        )
        NessieSwitchRow(
            session.adminText("agentPage.config.enableTodos"), form.draft.todos,
            { form.draft = form.draft.copy(todos = it) },
            lockedReason = if (session.viewer.isOwnerOrAdmin) null
            else session.adminText("agentPage.config.todosOwnerOnly"),
        )
        NessieListRow(
            session.adminText("agentSetup.advancedForm.tools"),
            leading = NessieRowLeading.Icon(NessieIconName.Tools), accessory = NessieRowAccessory.Chevron,
            onClick = { tools = true },
        )
    }
    NessieSheet(
        session.adminText("agentSetup.advancedForm.tools"), tools, { tools = false }, size = NessieSheetSize.Large,
    ) { Tools(form) }
}

@Composable
private fun Tools(form: AdminAgentForm) {
    val session = form.session
    val scope = rememberCoroutineScope()
    val catalog = form.toolCatalog
    val problem = form.toolProblem
    if (catalog != null) {
        AdminAgentToolPicker(session, catalog.groups, form.draft.tools) { key, on -> form.save.toggle(key, on) }
    } else if (problem != null) {
        NessieErrorState(
            problem, layout = NessieStateLayout.Inline, onRetry = { scope.launch { form.loadTools() } },
        )
    } else {
        NessieSpinner(label = session.adminText("agents.designer.tools.loading"))
    }
}
