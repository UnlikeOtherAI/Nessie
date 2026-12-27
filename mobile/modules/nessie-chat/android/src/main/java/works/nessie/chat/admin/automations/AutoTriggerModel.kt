package works.nessie.chat

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

private const val PROJECTS = "/api/v1/tasks/projects/"

/**
 * One trigger being made or edited (`useTriggerEditor`): its form, what the form reads, and how it is saved. A saved
 * trigger saves as it changes; a new one is created with a button.
 */
internal class AutoTriggerModel(
    val session: AdminSession, val registry: AutoTriggerRegistry, trigger: AutoValue?, val target: AutoTriggerTarget?,
) {
    val creating = trigger == null
    val saver = AutoSaver(session)
    val work = AutoWork()
    val boards = AutoQuery()
    val types = AutoQuery()
    val sources = AutoQuery()
    val endpoints = AutoQuery()
    val spaces = AutoQuery()
    val space = AutoQuery()
    val pages = AutoQuery()
    val mailboxes = AutoQuery()
    val mailRouting = AutoQuery()
    val tools = AutoQuery()
    val rules = AutoQuery()
    val epics = AutoQuery()
    val epic = AutoQuery()

    var form by mutableStateOf(AutoTriggerForm())
        private set
    var trigger by mutableStateOf(trigger)
        private set
    var acceptedFirstRunEdit = 0
        private set
    var ready by mutableStateOf(false)
        private set
    var errors by mutableStateOf(emptyMap<String, String>())
    var formError by mutableStateOf<String?>(null)

    /** The room a person must join before an email can be posted there. */
    var joinId by mutableStateOf("")

    /** The form breaks a rule, so nothing was sent. */
    var held by mutableStateOf(false)
        private set

    /** Typed secrets live here only while the editor is open. */
    var secret by mutableStateOf("")
    var secretError by mutableStateOf<String?>(null)
    var secretResult by mutableStateOf<String?>(null)
    var reconnect by mutableStateOf<String?>(null)
        private set

    // What the pickers are filtered by.
    var pageFilter by mutableStateOf("")
    var labelDraft by mutableStateOf("")
    var epicRoute by mutableStateOf<Int?>(null)
    var epicText by mutableStateOf("")
    var finished: (AutoValue) -> Unit = {}
    var close: () -> Unit = {}

    /** Fills the form once the names it chooses from are here. */
    fun begin() {
        if (!registry.loaded || ready) return
        val saved = trigger
        form = if (saved != null) AutoTriggerForm.of(saved, registry.channels) else {
            val document = target?.document
            val placed = registry.installations.isNotEmpty()
            AutoTriggerForm(
                workflow = (target?.agentId?.isEmpty() ?: placed) || placed && registry.agents.isEmpty(),
                agentId = Auto.filled(target?.agentId) ?: first(registry.agents),
                installationId = Auto.filled(target?.installationId)
                    ?: registry.installations.firstOrNull()?.id.orEmpty(),
                channelId = target?.channelId.orEmpty(), name = target?.name.orEmpty(),
                type = if (document == null) "manual" else "document_changed",
                document = document ?: AutoDocumentForm(),
            )
        }
        ready = true
        settle()
    }

    private fun first(agents: List<AutoValue>): String =
        (agents.firstOrNull { it["channelIds"].items.isNotEmpty() } ?: agents.firstOrNull())?.id.orEmpty()

    // MARK: What the form means

    val pinned: AutoTriggerTarget? = target?.takeIf { it.locked }
    val agent: AutoValue? get() = if (form.workflow) null else registry.agent(form.agentId)
    val assistant: Boolean get() = agent?.get("agentKind")?.text == "personal_assistant"
    val agentName: String get() = agent?.let { registry.agentName(it) }.orEmpty()
    val isEmail: Boolean get() = form.type == "event" && !form.workflow && form.email != null

    /** The catalogue is an ordinary agent's. */
    val catalogueOffered: Boolean get() = form.type == "event" && !form.workflow && !assistant
    val event: AutoTriggerEvent? get() = if (catalogueOffered && !isEmail) AutoTriggerEvent.named(form.event) else null
    val ownsChannel: Boolean get() = event?.inProject == false
    val worksInProject: Boolean get() = form.type in AutoTriggerForm.AGENT_ONLY || event?.inProject == true
    val privateTicket: Boolean get() =
        form.type == "ticket_changed" && agent?.get("visibility")?.text == "private"

    /** An email an agent answers belongs to Clients: it posts nowhere. */
    val clientsEmail: Boolean get() = isEmail && !assistant && form.email?.behavior != "review"
    val channel: AutoValue? get() = registry.channel(form.channelId)
    val signed: Boolean get() = trigger?.get("hasWebhookSigningSecret")?.yes == true

    val targetPinned: Boolean get() =
        !creating || pinned != null || registry.installations.isEmpty() || registry.agents.isEmpty()

    val eligibleAgents: List<AutoValue> get() = if (form.type !in AutoTriggerForm.AGENT_ONLY) registry.agents else {
        registry.agents.filter { it["agentKind"].text != "personal_assistant" }
    }

    /** The rooms this trigger may report in: the agent's own, and for project work its public project channels. */
    val channels: List<AutoValue> get() {
        val bound = agent?.get("channelIds")?.strings.orEmpty()
        return registry.channels.filter { room ->
            room.id in bound && when {
                privateTicket ->
                    room["type"].text == "dm" && room["visibility"].text == "private" && !room["isGroupDm"].yes
                else -> !worksInProject || AutoTriggerRegistry.isProjectRoom(room)
            }
        }
    }

    val visibilityIsChosen: Boolean get() {
        val agent = agent
        if (agent == null || assistant || agent["visibility"].text == "private") return false
        return when (form.type) {
            "manual", "scheduled", "interval" -> true
            "event" -> form.email == null && form.event == AutoTriggerForm.OPEN_EVENT
            "webhook" -> form.webhook.source == "generic"
            else -> false
        }
    }

    val visibility: String get() = form.visibility ?: when {
        trigger != null -> trigger?.get("visibility")?.text.orEmpty().ifEmpty { "team" }
        form.type == "scheduled" || form.type == "interval" -> "private"
        else -> "team"
    }

    /** A team webhook that becomes a person's own. One with a signature needs a new secret for that. */
    fun convertsWebhook(form: AutoTriggerForm): Boolean = trigger?.get("type")?.text == "webhook" &&
        trigger?.get("visibility")?.text == "team" && visibilityIsChosen && form.visibility == "private"

    /** A standing trigger set up in a person's own chat with an agent reports in a conversation of its own. */
    val reportsAlone: Boolean get() {
        val channel = channel
        if (!creating || form.workflow || clientsEmail || channel == null) return false
        if (channel["type"].text != "dm" || channel["isGroupDm"].yes) return false
        return when (form.type) {
            "scheduled" -> form.repeats
            "interval" -> true
            "event" -> isEmail || event == null
            "webhook" -> form.webhook.source != "untrusted"
            else -> false
        }
    }

    /** A mailbox a person's assistant or an agent reads. Creating stays shut while it may not be read. */
    val mailboxBlocked: Boolean get() {
        val choice = mailbox
        return creating && isEmail && choice != null && choice["readerEligible"].raw == false && !clientsEmail
    }
    val mailbox: AutoValue? get() = form.email?.choice(mailboxes.value(mailboxesPath))

    // MARK: Addresses the form reads

    val workProject: String get() = when (form.type) {
        "ticket_changed" -> if (privateTicket) form.ticket.projectId else channel?.get("projectId")?.text.orEmpty()
        "webhook" -> if (form.webhook.source == "sentry") form.webhook.sentry["projectId"].text else ""
        "event" -> if (event?.inProject == true) form.values["projectId"].text else ""
        else -> ""
    }
    private val workBoard: String get() {
        val id = if (form.type == "ticket_changed") form.ticket.boardId else form.webhook.sentry["boardId"].text
        return if (boardRows.any { it.id == id }) id else ""
    }
    val boardsPath: String? get() =
        if (workProject.isEmpty()) null else PROJECTS + segment(workProject) + "/boards"
    val boardRows: List<AutoValue> get() = boards.rows(boardsPath)
    val typesPath: String? get() {
        if (form.type != "ticket_changed" && form.type != "webhook" || workBoard.isEmpty()) return null
        return boardsPath + "/" + segment(workBoard) + "/types"
    }
    val typeRows: List<AutoValue> get() = types.value(typesPath)?.get("types")?.items.orEmpty()
    val sourcesPath: String? get() {
        if (workProject.isEmpty()) return null
        val base = PROJECTS + segment(workProject) + "/sources"
        if (event?.name == "board.issue_arrived") return base
        if (form.type != "ticket_changed" || workBoard.isEmpty()) return null
        return base + "?boardId=" + Auto.query(workBoard)
    }
    val endpointsPath: String? get() = "/api/v1/comms/endpoints".takeIf {
        event?.name == "social.page_comment" || event?.name == "clients.support_triage"
    }
    val spacesPath: String? get() {
        val project = channel?.get("projectId")?.text.orEmpty()
        if (form.type != "document_changed" || project.isEmpty()) return null
        return "/api/v1/knowledge/spaces?limit=100&projectId=" + Auto.query(project)
    }
    private val spaceBase: String? get() {
        if (form.type != "document_changed" || form.document.spaceId.isEmpty()) return null
        return "/api/v1/knowledge/spaces/" + segment(form.document.spaceId)
    }
    val spacePath: String? get() = spaceBase.takeIf {
        spaces.value(spacesPath) != null && spaces.rows(spacesPath).none { it.id == form.document.spaceId }
    }
    val pagesPath: String? get() = spaceBase?.let { "$it/page-summaries" }
    val mailboxesPath: String? get() {
        if (!isEmail || form.agentId.isEmpty()) return null
        return "/api/v1/workflows/agents/" + segment(form.agentId) + "/email-trigger-options"
    }

    /** The mailbox's own folder choices, read only when somebody else answers it already. */
    val mailRoutingPath: String? get() {
        val inbox = if (creating) inbox else null
        return if (inbox?.handover == null) null else inbox.path
    }
    val inbox: AutoInbox? get() = mailbox?.let { account ->
        val role = when {
            clientsEmail -> AutoInbox.Role.Clients
            assistant -> AutoInbox.Role.Watch
            else -> AutoInbox.Role.Reader
        }
        AutoInbox(account, form.agentId, agentName, role)
    }
    val research: AutoValue? get() = form.ticket.research?.takeIf { !it.isNull }
    val toolsPath: String? get() {
        if (form.type != "ticket_changed" || research == null || form.agentId.isEmpty()) return null
        return "/api/v1/integrations/products/deep-crm/agent-tools?agentId=" + Auto.query(form.agentId)
    }
    val rulesPath: String? get() {
        val id = research?.get("coordinatorAgentId")?.text.orEmpty()
        if (form.type != "ticket_changed" || id.isEmpty()) return null
        return "/api/v1/workflows/agents/" + segment(id) + "/triggers?state=live"
    }
    val epicsPath: String? get() {
        if (epicRoute == null || form.type != "webhook" || workBoard.isEmpty()) return null
        return "/api/v1/tasks/search?isEpic=true&limit=25&boardId=" + Auto.query(workBoard) +
            if (epicText.isBlank()) "" else "&query=" + Auto.query(epicText.trim())
    }
    val epicPath: String? get() {
        val id = epicRoute?.let { route(it) }?.get("epicId")?.text.orEmpty()
        return if (id.isEmpty()) null else "/api/v1/tasks/" + segment(id)
    }

    fun route(index: Int): AutoValue? = form.webhook.sentry["routes"].items.getOrNull(index)

    // MARK: Changes

    /** A person's change: it saves a trigger that exists. */
    fun change(typed: Boolean = false, edit: (AutoTriggerForm) -> AutoTriggerForm) {
        val next = edit(form)
        form = if (next.nextRun == form.nextRun) next else next.copy(firstRunEdit = form.firstRunEdit + 1)
        settle()
        if (creating) return
        val sent = form
        saver.save(typed) { through -> save(through, sent, "") }
    }

    /** What the form corrects by itself rides along with the person's next change. */
    fun settle() {
        if (!ready) return
        form = AutoTriggerSettle(this).settled(form) { form = it }
    }

    // MARK: Saved state, written by `AutoTriggerSave`

    fun show(refusal: AutoFormRefusal) {
        held = !creating
        val field = refusal.field
        errors = if (field == null) emptyMap() else mapOf(field to refusal.message)
        formError = if (field == null) refusal.message else null
    }

    fun settled(saved: AutoValue?, firstRunEdit: Int, reconnect: String?) {
        held = false
        errors = emptyMap()
        formError = null
        joinId = ""
        if (saved != null) {
            trigger = saved
            acceptedFirstRunEdit = firstRunEdit
            form = form.withCurrentFirstRun(saved, firstRunEdit)
        }
        if (reconnect != null) this.reconnect = reconnect
        if (saved?.get("visibility")?.text == "team") this.reconnect = null
    }

    fun trying() {
        held = false
    }
}
