package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** Which agent reads new mail, for the whole mailbox and for each folder that differs. */
@Composable
internal fun AdminAccountAutomation(session: AdminSession, accountId: String) {
    val path = ADMIN_ACCOUNTS_PATH + "/" + segment(accountId) + "/mail-automation"
    AdminPersonalHint(session.adminText("settingsConnections.mailAutomation.description"))
    AdminPersonalLoad(
        session, "admin-mail-automation-$accountId", 0, load = { session.get(path) },
        failure = session.adminText("settingsConnections.accountPage.loadError"),
    ) { data -> AdminMailRouting(session, path, data) }
}

internal data class AdminRoutingValues(
    val defaultAction: String, val folderActions: Map<String, String>, val readers: List<String>,
) {
    fun body(): JSONObject = JSONObject().put("defaultAction", defaultAction)
        .put("folderActions", JSONObject(folderActions)).put("inboxAgentIds", JSONArray(readers))

    companion object {
        fun of(settings: JSONObject): AdminRoutingValues {
            val folders = settings.obj("folderActions")
            val readers = settings.optJSONArray("inboxAgentIds")
            return AdminRoutingValues(
                settings.text("defaultAction"),
                folders.keys().asSequence().associateWith { folders.text(it) },
                (0 until (readers?.length() ?: 0)).map { readers?.optString(it).orEmpty() })
        }
    }
}

private fun adminFolderFallback(folder: JSONObject): String =
    if (folder.optBoolean("excluded")) "none" else "inherit"

@Composable
private fun AdminMailRouting(session: AdminSession, path: String, initial: JSONObject) {
    val actions = rememberActions()
    var saved by remember(path) { mutableStateOf<JSONObject?>(null) }
    var routing by remember(path) { mutableStateOf<AdminRoutingValues?>(null) }
    var added by remember(path) { mutableStateOf(listOf<String>()) }
    var adding by remember { mutableStateOf(false) }
    val settings = saved ?: initial
    val shown = routing ?: AdminRoutingValues.of(settings)
    val disabled = !settings.optBoolean("canManage") || actions.busy != null
    val folders = settings.rows("folders")
    val agents = settings.rows("agents")
    val states = settings.obj("readerStates")
    val failed = session.adminText("settingsConnections.mailSync.saveError")

    /** The choice shows at once; a refused save draws back what the server holds. */
    fun save(next: AdminRoutingValues) {
        if (next == shown || actions.busy != null) return
        routing = next
        actions.submitRecovering("save", {
            routing = null
            failed
        }) {
            saved = session.put(path, next.body())
            routing = null
        }
    }

    fun choose(folder: JSONObject, action: String) {
        added = added - folder.id
        val without = shown.folderActions - folder.id
        val next = if (action == adminFolderFallback(folder)) without else without + (folder.id to action)
        save(shown.copy(folderActions = next))
    }

    AdminPersonalProblem(actions.error)
    NessieSection {
        AdminRoutingPicker(
            session, session.adminText("settingsConnections.mailAutomation.default"), shown.defaultAction,
            inherits = false, agents, states.obj(shown.defaultAction).text("name"), disabled,
        ) { save(shown.copy(defaultAction = it)) }
    }
    AdminReaderState(session, states.obj(shown.defaultAction))

    val inbox = folders.firstOrNull { folder ->
        if (folder.isNull("inbox")) folder.id.uppercase() == "INBOX" else folder.optBoolean("inbox")
    }
    val known = agents.map { it.id to it.text("name") }
    val retired = shown.readers.mapNotNull { id ->
        val name = states.obj(id).text("name")
        if (name.isNotEmpty() && known.none { it.first == id }) id to name else null
    }
    val listedReaders = known + retired
    if (inbox != null && listedReaders.isNotEmpty()) {
        val override = shown.folderActions[inbox.id]?.let { it != "inherit" } ?: false
        NessieSection(
            title = session.adminText("settingsConnections.mailAutomation.inboxReaders"),
            footer = if (override) {
                session.adminText("settingsConnections.mailAutomation.inboxOverride")
            } else {
                null
            },
        ) {
            listedReaders.forEach { (id, name) ->
                key(id) {
                    val checked = id in shown.readers
                    val locked = !settings.optBoolean("canManage") || override ||
                        (!checked && shown.readers.size >= 20)
                    NessieSwitchRow(
                        name, checked,
                        { save(shown.copy(readers = if (checked) shown.readers - id else shown.readers + id)) },
                        lockedReason = if (locked) "" else null)
                }
            }
        }
        shown.readers.forEach { id -> key(id) { AdminReaderState(session, states.obj(id)) } }
    }

    val listed = folders.filter { it.id in shown.folderActions || it.id in added }
    val unlisted = folders.filter { folder -> listed.none { it.id == folder.id } }
    if (listed.isNotEmpty()) {
        NessieSection {
            listed.forEach { folder ->
                key(folder.id) {
                    val selected = shown.folderActions[folder.id] ?: adminFolderFallback(folder)
                    AdminRoutingPicker(
                        session, folder.text("name"), selected, inherits = true, agents,
                        states.obj(selected).text("name"), disabled,
                    ) { choose(folder, it) }
                }
            }
        }
    }
    if (!disabled && unlisted.isNotEmpty()) {
        val title = session.adminText("settingsConnections.mailAutomation.differentForFolder")
        AdminPersonalButtons { NessieButton(title, { adding = true }, icon = NessieIconName.Plus) }
        NessieSelectSheet(
            title, adding, { adding = false }, unlisted.map { NessieOption(it.id, it.text("name")) },
            session.adminText("settingsConnections.mailAutomation.add"), null,
        ) { added = added + it }
    }
    AdminPersonalHint(session.adminText("settingsConnections.mailAutomation.permissionHint"))
    val responder = settings.optJSONObject("clientsResponder")
    if (responder != null) {
        NessieSection {
            NessieListRow(
                session.adminText("settingsConnections.mailAutomation.manageClients"),
                subtitle = session.adminText(
                    "settingsConnections.mailAutomation.clientsResponder", "name" to responder.text("name")),
                accessory = NessieRowAccessory.Chevron, subtitleLines = 6,
                onClick = { session.open(responder.text("settingsUrl")) })
        }
    }
}

/** A warning under a choice whose trigger is not running. */
@Composable
private fun AdminReaderState(session: AdminSession, state: JSONObject) {
    val status = state.text("status")
    if (status.isEmpty() || status == "active") return
    val trigger = state.text("triggerId")
    val word = when (status) {
        "removed" -> session.adminText("triggers.detail.ticketTriggerRemoved")
        "needs_reauthorization" -> session.adminText("triggers.status.needsReauthorization")
        "paused" -> session.adminText("triggers.status.paused")
        else -> session.adminText("triggers.status.error")
    }
    NessieSection {
        NessieListRow(
            word, accessory = if (trigger.isEmpty()) null else NessieRowAccessory.Chevron,
            destructive = true, titleLines = 3,
            onClick = {
                if (trigger.isNotEmpty()) session.open("/admin/automations/triggers/" + segment(trigger))
            })
    }
}

/** One routing choice as a row that opens the list of readers. */
@Composable
private fun AdminRoutingPicker(
    session: AdminSession, title: String, selected: String, inherits: Boolean, agents: List<JSONObject>,
    stateName: String, disabled: Boolean, choose: (String) -> Unit,
) {
    var choosing by remember { mutableStateOf(false) }
    val none = session.adminText("settingsConnections.mailAutomation.none")
    val inherit = if (inherits) {
        listOf(NessieOption("inherit", session.adminText("settingsConnections.mailAutomation.inherit")))
    } else {
        emptyList()
    }
    val options = inherit + NessieOption("none", none) + agents.map { NessieOption(it.id, it.text("name")) }
    val current = options.firstOrNull { it.value == selected }?.title ?: stateName.ifEmpty { none }
    NessieListRow(
        title, subtitle = current, accessory = if (disabled) null else NessieRowAccessory.Chevron,
        onClick = { if (!disabled) choosing = true })
    NessieSelectSheet(title, choosing, { choosing = false }, options, title, selected, choose)
}
