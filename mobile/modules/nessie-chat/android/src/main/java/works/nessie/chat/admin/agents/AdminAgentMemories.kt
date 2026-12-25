package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private const val LONGEST_SEARCH = 2000
private val memoryStores = listOf("local", "learned", "remember")

/** What an agent has learned, and the switch that keeps it learning. */
@Composable
internal fun AdminAgentMemories(session: AdminSession, agent: AdminAgentRecord) {
    val actions = rememberAdminAgentActions(session)
    var opened by remember { mutableStateOf<String?>(null) }
    var forgotten by remember { mutableStateOf(false) }
    AdminAgentLine(session.adminText("agents.memories.description"))
    AdminAgentLoad(
        session, AdminAgentPath.agent(agent.id, "/memory"), actions.version,
        explain = { AdminAgentMemoryWords.refusal(session, it) },
    ) { answer ->
        AdminAgentStack {
            val settings = answer.obj("data")
            val connection = settings.obj("connection")
            val connected = connection.optBoolean("configured") && connection.optBoolean("identityReady")
            LearningSwitch(session, agent, settings, actions)
            AdminAgentNote(session.adminText("agents.memories.localAvailable"))
            if (connection.optBoolean("configured") && !connected) {
                AdminAgentNote(session.adminText("agents.memories.identityRequired"), tone = NessieTone.Warning)
            }
            MemoryLists(
                session, agent, connected, actions.version, forgotten, dismiss = { forgotten = false },
            ) { revision ->
                forgotten = false
                opened = revision
            }
        }
    }
    NessieSheet(
        session.adminText("agents.memories.memories"), opened != null, { opened = null },
        size = NessieSheetSize.Large,
    ) {
        opened?.let { revision ->
            AdminAgentMemory(session, agent.id, revision, changed = { actions.refresh() }) {
                opened = null
                forgotten = true
            }
        }
    }
}

@Composable
private fun LearningSwitch(
    session: AdminSession, agent: AdminAgentRecord, settings: JSONObject, actions: AdminAgentActions,
) {
    NessieSection {
        NessieSwitchRow(
            session.adminText("agents.memories.switchLabel"), settings.optBoolean("enabled"),
            { enabled ->
                actions.run("switch") {
                    session.put(AdminAgentPath.agent(agent.id, "/memory"), agentBody("enabled" to enabled))
                    actions.refresh()
                }
            },
            detail = session.adminText("agents.memories.switchDescription"), isBusy = actions.busy != null,
            lockedReason = if (settings.optBoolean("canChange")) null else settings.text("refusal"),
        )
    }
    actions.refusal?.let {
        AdminAgentNote(AdminAgentMemoryWords.refusal(session, it), tone = NessieTone.Danger)
    }
}

@Composable
private fun MemoryLists(
    session: AdminSession, agent: AdminAgentRecord, connected: Boolean, version: Int, forgotten: Boolean,
    dismiss: () -> Unit, open: (String) -> Unit,
) {
    var scope by remember { mutableStateOf("personal") }
    var words by remember { mutableStateOf("") }
    var search by remember { mutableStateOf("") }
    var counts by remember { mutableStateOf<Map<String, Int>>(emptyMap()) }
    val personal = scope == "personal"
    NessiePageMargin {
        NessieSegmentedControl(
            session.adminText("agents.memories.scope"), scope, { scope = it },
            options = listOf(
                NessieOption("personal", session.adminText("agents.memories.personal")),
                NessieOption("shared", session.adminText("agents.memories.shared")),
            ),
        )
    }
    AdminAgentLine(
        if (personal) session.adminText("agents.memories.personalDescription")
        else session.adminText("agents.memories.sharedDescription"),
    )
    NessiePageMargin {
        NessieSearchField(
            words,
            {
                words = it
                if (it.isEmpty()) search = ""
            },
            placeholder = session.adminText("agents.memories.search"),
            onSubmit = { search = words.trim().take(LONGEST_SEARCH) },
        )
    }
    if (forgotten) {
        AdminAgentNote(session.adminText("agents.memories.forgotten"), tone = NessieTone.Success, onDismiss = dismiss)
    }
    val shown = memoryStores.filter { connected || it != "remember" }
    for (store in shown) {
        val asked = "$scope|$search|$store"
        key(asked) {
            val path = AdminAgentPath.query(
                AdminAgentPath.agent(agent.id, "/memories"), "scope" to scope, "store" to store, "query" to search,
            )
            MemoryList(session, path, version, storeTitle(session, store, personal), open) { count ->
                counts = counts + (asked to count)
            }
        }
    }
    if (shown.all { counts["$scope|$search|$it"] == 0 }) {
        NessieEmptyState(
            if (search.isEmpty()) session.adminText("agents.memories.empty")
            else session.adminText("agents.memories.emptySearch"),
            icon = NessieIconName.Brain,
        )
    }
}

private fun storeTitle(session: AdminSession, store: String, personal: Boolean): String = when (store) {
    "local" -> session.adminText("agents.memories.savedPreferences")
    "learned" -> session.adminText("agents.memories.procedures")
    else -> if (personal) session.adminText("agents.memories.learned")
    else session.adminText("agents.memories.keptForTeam")
}

@Composable
private fun MemoryList(
    session: AdminSession, path: String, version: Int, title: String, open: (String) -> Unit, counted: (Int) -> Unit,
) {
    AdminAgentFeed(
        session, path, version, explain = { AdminAgentMemoryWords.refusal(session, it) },
        slice = { answer ->
            val data = answer.obj("data")
            // The person's own card comes with the first page and is drawn above the rows.
            val card = listOfNotNull(data.optJSONObject("card"))
            AdminAgentSlice(card + data.rows("records"), answer.obj("meta").text("nextCursor"))
        },
    ) { rows ->
        val card = rows.firstOrNull { it.agentHolds("slots") } ?: JSONObject()
        val records = rows.filterNot { it.agentHolds("slots") }
        val slots = card.rows("slots")
        val entries = card.rows("entries")
        val count = records.size + slots.size + entries.size
        LaunchedEffect(count) { counted(count) }
        MemoryGroup(session, session.adminText("agents.memories.card"), slots, open)
        MemoryGroup(session, session.adminText("agents.memories.cardEntries"), entries, open)
        if (card.agentWhole("omitted") > 0) AdminAgentLine(session.adminText("agents.memories.cardOmitted"))
        MemoryGroup(session, title, records, open)
    }
}

@Composable
private fun MemoryGroup(session: AdminSession, title: String, rows: List<JSONObject>, open: (String) -> Unit) {
    if (rows.isEmpty()) return
    NessieSection(title = title) {
        for (row in rows) key(row.text("revisionId")) {
            val slot = row.text("slot")
            NessieListRow(
                row.text("text"),
                subtitle = agentJoined(
                    if (slot.isEmpty()) null else AdminAgentMemoryWords.slot(session, slot),
                    AdminAgentMemoryWords.role(session, row.text("role")), AdminAgentMemoryWords.state(session, row),
                    if (row.optBoolean("otherAgent")) session.adminText("agents.memories.byAnotherAgent") else null,
                ),
                leading = NessieRowLeading.Icon(NessieIconName.Brain), accessory = NessieRowAccessory.Chevron,
                titleLines = 4, onClick = { open(row.text("revisionId")) },
            )
        }
    }
}

/** The names of what a memory is, how far it is trusted and where it came from. */
internal object AdminAgentMemoryWords {
    fun role(session: AdminSession, role: String): String = session.adminText("agents.memories.roles." + role)
    fun slot(session: AdminSession, slot: String): String = session.adminText("agents.memories.slots." + slot)

    fun state(session: AdminSession, memory: JSONObject): String {
        val state = memory.text("state")
        if (memory.agentHolds("learning")) {
            when (state) {
                "candidate", "provisional" -> return session.adminText("agents.memories.learningStates.candidate")
                "active" -> return session.adminText("agents.memories.reliable")
                "suspended" -> return session.adminText("agents.memories.learningStates.suspended")
            }
        }
        return session.adminText("agents.memories.states." + state)
    }

    fun source(session: AdminSession, source: JSONObject): String {
        val label = source.text("label")
        val named = "name" to label
        return when (source.text("kind")) {
            "channel" -> if (label.isEmpty()) session.adminText("agents.memories.sources.conversation")
            else session.adminText("agents.memories.sources.channel", named)
            "project" -> if (label.isEmpty()) session.adminText("agents.memories.sources.someProject")
            else session.adminText("agents.memories.sources.project", named)
            "team" -> if (label.isEmpty()) session.adminText("agents.memories.sources.yourTeam")
            else session.adminText("agents.memories.sources.team", named)
            "organization" -> session.adminText("agents.memories.sources.organization")
            "personal" -> session.adminText("agents.memories.sources.personal")
            "document" -> session.adminText("agents.memories.sources.document")
            else -> label.ifEmpty { session.adminText("agents.memories.sources.document") }
        }
    }

    /** What went wrong, from the server's stable code. A failed read is never shown as "nothing kept". */
    fun refusal(session: AdminSession, error: Throwable): String {
        val generic = session.adminText("agents.memories.errors.generic")
        return when (error.agentCode) {
            "AGENT_MEMORY_SWITCH_DENIED" -> session.errorMessage(error, generic)
            "MEMORY_NOT_CONFIGURED" -> session.adminText("agents.memories.errors.MEMORY_NOT_CONFIGURED")
            "MEMORY_IDENTITY_REQUIRED" -> session.adminText("agents.memories.errors.MEMORY_IDENTITY_REQUIRED")
            "MEMORY_NOT_PAIRED" -> session.adminText("agents.memories.errors.MEMORY_NOT_PAIRED")
            "MEMORY_REFUSED" -> session.adminText("agents.memories.errors.MEMORY_REFUSED")
            "MEMORY_UNAVAILABLE" -> session.adminText("agents.memories.errors.MEMORY_UNAVAILABLE")
            "MEMORY_NOT_FOUND" -> session.adminText("agents.memories.errors.MEMORY_NOT_FOUND")
            "MEMORY_WRITE_DENIED" -> session.adminText("agents.memories.errors.MEMORY_WRITE_DENIED")
            "MEMORY_UNCHANGED" -> session.adminText("agents.memories.errors.MEMORY_UNCHANGED")
            else -> generic
        }
    }
}
