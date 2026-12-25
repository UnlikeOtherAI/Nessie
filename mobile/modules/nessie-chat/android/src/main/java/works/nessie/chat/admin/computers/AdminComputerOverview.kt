package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import org.json.JSONObject
import works.nessie.ui.*

/** A computer's state, its name, who uses it from Nessie and what was allowed on the computer itself. */
@Composable
internal fun AdminComputerOverview(
    session: AdminSession,
    data: AdminComputerData,
    actions: PageActions,
    show: (String) -> Unit,
) {
    var models by remember { mutableStateOf(false) }
    val sync = data.sync
    if (data.canManage && sync?.text("status") == "requested") {
        NessieSection {
            NessieListRow(
                session.adminText("computerPage.overview.syncReview"),
                subtitle = session.adminText(
                    "computerPage.overview.syncRequest", "name" to data.name,
                    "folder" to sync.text("rootLabel")
                        .ifEmpty { session.adminText("computerPage.sync.folderUnknown") },
                ),
                leading = NessieRowLeading.Dot(NessieTone.Warning), accessory = NessieRowAccessory.Chevron,
                subtitleLines = 6, onClick = { show("sync") },
            )
        }
    }
    AdminComputerNow(session, data, show)
    if (data.canManage) AdminComputerRename(session, data, actions)
    AdminComputerInNessie(session, data, show)
    AdminComputerOnComputer(session, data) { models = true }
    NessieSheet(
        session.adminText("computerPage.modelsDialog"), models, { models = false }, size = NessieSheetSize.Large,
    ) { AdminComputerModels(session, data.id) }
}

@Composable
private fun AdminComputerNow(session: AdminSession, data: AdminComputerData, show: (String) -> Unit) {
    val seen = if (data.presence == "online") "" else session.adminText(
        "computerPage.overview.lastSeen", "ago" to session.computerAgo(data.record.text("lastSeenAt")),
    )
    val running = data.running
    val sessions = if (running == 0) session.adminText("computerPage.overview.runningNone")
    else session.adminText("computerPage.overview.running_${session.computerForm(running)}", "count" to running)
    NessieSection {
        NessieListRow(
            session.adminText("computerPage.overview.now"),
            subtitle = listOf(session.computerStatusTitle(data), seen).filter(String::isNotEmpty)
                .joinToString(" "),
            subtitleLines = 8,
        )
        NessieListRow(
            session.adminText("computerPage.overview.seeSessions"), subtitle = sessions,
            accessory = NessieRowAccessory.Chevron, onClick = { show("sessions") },
        )
    }
}

@Composable
private fun AdminComputerRename(session: AdminSession, data: AdminComputerData, actions: PageActions) {
    var label by remember(data.id) { mutableStateOf(data.name) }
    val field = session.adminText("computerPage.rename.label")
    NessiePageMargin {
        NessieFormField(field) { NessieTextField(label, { label = it }, field, maxLength = 120) }
    }
    val next = label.trim()
    if (next.isEmpty() || next == data.name) return
    AdminComputerButton(session.adminText("common.save"), busy = actions.busy == "rename") {
        actions.computerWrite("rename", session.adminText("computerPage.errors.rename")) {
            session.patch(adminComputerPath(data.id), JSONObject().put("label", next))
        }
    }
}

@Composable
private fun AdminComputerInNessie(session: AdminSession, data: AdminComputerData, show: (String) -> Unit) {
    val sharing = data.sharing
    if (!data.canManage && sharing == null) return
    NessieSection {
        if (data.canManage) AdminComputerAllowedAgents(session, data.id) { show("agents") }
        if (sharing != null) {
            NessieListRow(
                session.adminText("computerPage.people.title"), subtitle = session.whoUses(sharing),
                accessory = NessieRowAccessory.Chevron, subtitleLines = 8, onClick = { show("people") },
            )
        }
    }
}

/** The agents already allowed, and the way to choose them. */
@Composable
private fun AdminComputerAllowedAgents(session: AdminSession, computerId: String, open: () -> Unit) {
    var names by remember { mutableStateOf(emptyList<String>()) }
    LaunchedEffect(computerId) {
        val agents = adminComputerOptional { AdminComputerGrants.read(session, computerId) }
            ?: return@LaunchedEffect
        names = agents.filter { it.optBoolean("allowed") }.map { it.text("name") }
    }
    NessieListRow(
        session.adminText("computerPage.overview.chooseAgents"),
        subtitle = if (names.isEmpty()) session.adminText("computerPage.overview.agentsNone")
        else names.joinToString(", "),
        accessory = NessieRowAccessory.Chevron, subtitleLines = 6, onClick = open,
    )
}

private fun AdminSession.whoUses(sharing: JSONObject): String {
    val people = sharing.rows("people")
    val ownerId = sharing.text("ownerUserId")
    var owner = people.firstOrNull { it.text("userId") == ownerId }?.text("name").orEmpty()
    if (owner.isEmpty() && ownerId == viewer.userId) owner = viewer.displayName
    if (owner.isEmpty()) owner = unknownUser()
    val names = people.filter { it.text("userId") != ownerId }.map { it.text("name") }
    var words = when {
        sharing.optBoolean("everyone") -> adminText("computerPage.overview.whoTeam", "team" to viewer.teamName)
        names.isEmpty() -> adminText("computerPage.overview.whoOwner", "owner" to owner)
        else -> adminText(
            "computerPage.overview.whoPeople", "owner" to owner, "names" to names.joinToString(", "),
        )
    }
    val projects = sharing.rows("projects").map { it.text("name") }
    if (projects.isNotEmpty()) {
        words += adminText("computerPage.overview.whoProjects", "names" to projects.joinToString(", "))
    }
    return words
}

@Composable
private fun AdminComputerOnComputer(session: AdminSession, data: AdminComputerData, models: () -> Unit) {
    val name = "name" to data.name
    val revision = data.latestActive
    NessieSection {
        NessieListRow(
            session.adminText("computerPage.overview.setThere", name),
            subtitle = session.adminText("computerPage.overview.setThereDescription", name),
            titleLines = 4, subtitleLines = 8,
        )
        if (!data.canManage && revision == null) {
            NessieListRow(session.adminText("computerPage.overview.allowedHidden", name), titleLines = 8)
        } else if (revision != null) {
            AdminComputerAllowed(session, revision)
        } else {
            NessieListRow(session.adminText("computerPage.overview.allowedNone", name), titleLines = 8)
        }
        val names = data.hosts.flatMap { it.rows("models") }.map(::modelName)
        NessieListRow(
            session.adminText("computerPage.overview.models"),
            subtitle = if (names.isEmpty()) session.adminText("computerPage.overview.modelsNone")
            else names.joinToString(", "),
            accessory = if (names.isEmpty()) null else NessieRowAccessory.Chevron,
            subtitleLines = 10, onClick = if (names.isEmpty()) null else models,
        )
    }
    if (data.canManage) AdminComputerLocalApps(session, data)
}

private fun modelName(model: JSONObject) = model.text("displayName").ifEmpty { model.text("name") }

@Composable
private fun AdminComputerAllowed(session: AdminSession, revision: JSONObject) {
    val keys = revision.strings("operationKeys")
    val folders = if (keys.any { it.startsWith("file.") }) revision.strings("workspaceFolders") else emptyList()
    val programs = if ("command.run" in keys) revision.strings("commandAllowlist") else emptyList()
    var apps = emptyList<String>()
    if (keys.any { it.startsWith("mcp.") }) {
        apps = revision.strings("mcpServers").filter { it != "coding-sessions" }
            .map { if (it == "kelpie") "Kelpie" else it }
    }
    apps = apps + revision.obj("codingSessions").strings("agents").map(::adminComputerAgentName)
    AdminComputerValues(
        session.adminText("computerPage.overview.folders"), folders,
        session.adminText("computerPage.overview.foldersNone"),
    )
    AdminComputerValues(
        session.adminText("computerPage.overview.programs"), programs,
        session.adminText("computerPage.overview.programsNone"),
    )
    AdminComputerValues(
        session.adminText("computerPage.overview.apps"), apps,
        session.adminText("computerPage.overview.appsNone"),
    )
}

@Composable
private fun AdminComputerValues(title: String, values: List<String>, none: String) {
    NessieListRow(
        title, subtitle = if (values.isEmpty()) none else values.joinToString(", "),
        titleLines = 4, subtitleLines = 20,
    )
}

/** What the computer last said about each local app its policy names. */
@Composable
private fun AdminComputerLocalApps(session: AdminSession, data: AdminComputerData) {
    val report = data.access.rows("localMcp")
    val named = data.latestActive?.strings("mcpServers").orEmpty().filter { it != "coding-sessions" }
    if (report.isEmpty() && named.isEmpty()) return
    NessieSection {
        report.filter { it.text("server") != "coding-sessions" }.forEach { AdminComputerLocalApp(session, it) }
        named.filter { server -> report.none { it.text("server") == server } }.forEach { server ->
            NessieListRow(
                if (server == "kelpie") "Kelpie" else server,
                subtitle = session.adminText("computerPage.localApps.unreported"), subtitleLines = 4,
            )
        }
    }
}

@Composable
private fun AdminComputerLocalApp(session: AdminSession, status: JSONObject) {
    val server = status.text("server")
    val name = if (server == "kelpie") "Kelpie" else server
    NessieListRow(
        name,
        subtitle = if (status.optBoolean("available")) session.adminText("computerPage.localApps.available")
        else session.unavailableApp(status.text("reason"), name),
        subtitleLines = 6,
    )
    status.rows("kelpieDevices").forEach { device ->
        NessieListRow(
            device.text("name"),
            subtitle = devDetails(
                device.text("model"),
                if (device.optBoolean("paired")) session.adminText("computerPage.localApps.paired")
                else session.adminText("computerPage.localApps.pair"),
            ),
            subtitleLines = 4,
        )
    }
}

private fun AdminSession.unavailableApp(reason: String, name: String): String = when (reason) {
    "not_installed", "launch_failed", "handshake_failed", "unsupported_platform", "not_probed" ->
        adminText("computerPage.localApps.${reason}", "name" to name)
    else -> adminText("computerPage.localApps.unavailable", "name" to name)
}

/** The models this computer runs, each connection paused or resumed by its owner. */
@Composable
private fun AdminComputerModels(session: AdminSession, computerId: String) {
    val actions = rememberActions()
    actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
    AdminComputerLoad(
        session, key = actions.version,
        load = { session.get("/api/v1/inference/local/hosts").rows("hosts") },
    ) { all ->
        val hosts = all.filter { it.text("executorId") == computerId }
        if (hosts.isEmpty()) NessieEmptyState(session.adminText("computerPage.modelsNone"))
        hosts.forEach { AdminComputerHost(session, it, actions) }
    }
}

@Composable
private fun AdminComputerHost(session: AdminSession, host: JSONObject, actions: PageActions) {
    val resource = host.optJSONObject("resource")
    val paused = (resource ?: host).optBoolean("paused")
    val role = host.text("role")
    NessieSection {
        host.rows("models").forEach { NessieListRow(modelName(it)) }
    }
    if (role !in listOf("local_weights", "local_cli") || host.text("status") == "revoked") return
    val cli = role == "local_cli"
    AdminComputerButton(
        session.hostControl(host, paused), NessieButtonVariant.Secondary, busy = actions.busy == host.id,
    ) {
        val failure = if (cli) session.adminText("settingsConnections.localInference.cli.actionFailed")
        else session.adminText("settingsConnections.localInference.host.actionFailed")
        actions.computerWrite(host.id, failure) {
            val verb = if (paused) "resume" else "pause"
            session.post("/api/v1/inference/local/hosts/${segment(host.id)}/$verb")
        }
    }
}

private fun AdminSession.hostControl(host: JSONObject, paused: Boolean): String {
    if (host.text("role") == "local_cli") {
        val engine = "engine" to if (host.obj("cli").text("engine") == "codex") "Codex" else "Claude Code"
        return if (paused) adminText("settingsConnections.localInference.cli.resume", engine)
        else adminText("settingsConnections.localInference.cli.pause", engine)
    }
    return if (paused) adminText("settingsConnections.localInference.host.resume")
    else adminText("settingsConnections.localInference.host.pause")
}
