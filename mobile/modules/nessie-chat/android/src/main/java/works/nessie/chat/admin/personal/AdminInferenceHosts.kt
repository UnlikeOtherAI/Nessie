package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

private const val ADMIN_HOST_PATH = "/api/v1/inference/local/hosts"
private const val ADMIN_CHATGPT_USAGE = "https://chatgpt.com/settings/usage"

/** The models one kind of source serves from the person's own computers, with their controls. */
@Composable
internal fun AdminInferenceHosts(session: AdminSession, role: String) {
    val actions = rememberActions()
    val personal = role == "chatgpt"
    if (personal) {
        NessieSectionHeader(session.adminText("settingsConnections.localInference.chatgpt.title"))
    } else {
        NessieSectionHeader(session.adminText("settingsConnections.localOllama.title"))
        AdminPersonalHint(session.adminText("settingsConnections.localOllama.description"))
        NessieSection {
            NessieListRow(
                session.adminText("settingsConnections.localOllama.pairedExecutors"),
                accessory = NessieRowAccessory.Chevron, onClick = { session.open("/admin/computers") })
        }
    }
    AdminPersonalProblem(actions.error)
    AdminPersonalLoad(
        session, "admin-hosts-$role", actions.version,
        requireCurrent = personal,
        load = {
            val hosts = session.get(ADMIN_HOST_PATH)
            val computers = try {
                adminPersonalList(session, "/api/v1/executors")
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                emptyList()
            }
            hosts to computers
        },
        failure = if (personal) {
            session.adminText("settingsConnections.localInference.chatgpt.loadFailed")
        } else {
            session.adminText("settingsConnections.localInference.host.loadFailed")
        },
    ) { (data, computers) ->
        val unavailable = personal && data.has("chatgptAvailable") && !data.optBoolean("chatgptAvailable")
        val hosts = data.rows("hosts").filter { it.text("role") == role }
        if (personal) {
            AdminPersonalHint(
                if (unavailable) {
                    session.adminText("settingsConnections.localInference.chatgpt.unavailableHere")
                } else {
                    session.adminText("settingsConnections.localInference.personalPlanDisclosure")
                })
        }
        when {
            unavailable -> Unit
            hosts.isNotEmpty() -> hosts.forEach { host ->
                key(host.id) { AdminInferenceHost(session, host, computers, actions) }
            }
            personal -> NessieSection {
                NessieListRow(
                    session.adminText("settingsConnections.localInference.chatgpt.setup"),
                    subtitle = session.adminText("settingsConnections.localInference.openComputer"),
                    accessory = NessieRowAccessory.Chevron, titleLines = 5, subtitleLines = 3,
                    onClick = { session.open("/admin/computers") })
            }
            else -> NessieEmptyState(session.adminText("settingsConnections.localOllama.notConnected"))
        }
    }
}

private class AdminHostFacts(val session: AdminSession, val host: JSONObject) {
    val personal = host.text("role") == "chatgpt"
    val resource = host.optJSONObject("resource")
    val paused = resource?.optBoolean("paused") ?: host.optBoolean("paused")
    val uncertain = resource?.text("healthReason") == "termination_uncertain"

    fun word(key: String): String =
        if (personal) session.adminText("settingsConnections.localInference.chatgpt.${key}")
        else session.adminText("settingsConnections.localInference.host.${key}")

    fun availability(): String = when (host.text("availability")) {
        "online" -> session.adminText("settingsConnections.localInference.host.onlineLabel")
        "offline" -> session.adminText("settingsConnections.localInference.host.offlineLabel")
        else -> session.adminText("settingsConnections.localInference.host.unknownLabel")
    }

    fun state(): String {
        val empty = host.rows("models").isEmpty()
        return when {
            host.text("status") == "revoked" ->
                session.adminText("settingsConnections.localInference.host.revoked")
            host.text("status") == "needs_rebinding" ->
                session.adminText("settingsConnections.localInference.host.needsRebinding")
            uncertain -> word("terminationUncertain")
            paused -> session.adminText("settingsConnections.localInference.host.paused")
            host.text("availability") == "unknown" ->
                session.adminText("settingsConnections.localInference.host.unknown")
            host.text("availability") == "offline" ->
                session.adminText("settingsConnections.localInference.host.offline")
            personal && empty ->
                session.adminText("settingsConnections.localInference.personalPlanUnavailable")
            personal -> session.adminText("agents.availability.chatgpt.online")
            empty -> session.adminText("settingsConnections.localInference.host.onlineNoModels")
            else -> session.adminText("settingsConnections.localInference.host.onlineReady")
        }
    }
}

/** One source: its state, the ChatGPT model, concurrent requests, pause and disconnect. */
@Composable
private fun AdminInferenceHost(
    session: AdminSession, host: JSONObject, computers: List<JSONObject>, parent: PageActions,
) {
    var disconnecting by remember { mutableStateOf(false) }
    val facts = AdminHostFacts(session, host)
    val executor = host.text("executorId")
    val onComputer = host.text("transport") == "executor"
    val computerName = computers.firstOrNull { it.id == executor }?.text("label")
        ?: host.text("displayLabel")
    val name = when {
        host.text("transport") == "desktop" ->
            session.adminText("settingsConnections.localOllama.desktopLabel")
        facts.personal -> host.text("displayLabel")
        else -> computerName
    }

    fun act(action: String) {
        parent.adminSave(session, host.id, facts.word("actionFailed")) {
            session.post("$ADMIN_HOST_PATH/${segment(host.id)}/$action")
        }
    }

    NessieSection {
        NessieListRow(
            name, subtitle = if (facts.personal) facts.state() + "\n" + computerName else facts.state(),
            meta = facts.availability(),
            accessory = if (onComputer) NessieRowAccessory.Chevron else null, subtitleLines = 5,
            onClick = {
                if (onComputer && executor.isNotEmpty()) session.open("/admin/computers/" + segment(executor))
            })
        if (facts.personal) {
            NessieListRow(
                session.adminText("settingsConnections.localInference.manageChatgptUsage"),
                subtitle = session.adminText("settingsConnections.localInference.usingChatgptPlan"),
                leading = NessieRowLeading.Icon(NessieIconName.ExternalLink),
                onClick = { session.openExternal(ADMIN_CHATGPT_USAGE) })
        }
    }
    if (host.text("status") == "revoked") return
    if (facts.personal) AdminChatgptModel(session, host, parent)
    if (facts.resource != null) AdminHostCapacity(session, facts, parent)
    AdminPersonalButtons {
        NessieButton(
            facts.word(if (facts.paused) "resume" else "pause"),
            { act(if (facts.paused) "resume" else "pause") },
            isLoading = parent.busy == host.id, enabled = parent.busy == null && !facts.uncertain)
        NessieButton(
            facts.word("disconnect"), { disconnecting = true }, destructive = true,
            enabled = parent.busy == null)
    }
    NessieConfirm(
        disconnecting, facts.word("disconnectTitle"), facts.word("disconnect"),
        session.adminText("common.cancel"),
        onConfirm = {
            disconnecting = false
            act("revoke")
        },
        onDismiss = { disconnecting = false }, message = facts.word("disconnectBody"),
    )
}

@Composable
private fun AdminHostCapacity(session: AdminSession, facts: AdminHostFacts, parent: PageActions) {
    var choosing by remember { mutableStateOf(false) }
    val current = facts.resource?.optInt("capacity") ?: 0
    val title = session.adminText("settingsConnections.localInference.requestsAtOnce")
    val footer = if (facts.personal) null
    else session.adminText("settingsConnections.localInference.host.sharedCapacity")
    NessieSection(footer = footer) {
        NessieListRow(
            title, accessory = NessieRowAccessory.Value(current.toString()), onClick = { choosing = true })
    }
    NessieSelectSheet(
        title, choosing, { choosing = false }, (1..16).map { NessieOption(it, it.toString()) }, title, current,
    ) { capacity ->
        parent.adminSave(session, facts.host.id, facts.word("capacityFailed")) {
            session.post(
                "$ADMIN_HOST_PATH/${segment(facts.host.id)}/capacity", JSONObject().put("capacity", capacity))
        }
    }
}

private fun adminModelValue(model: JSONObject, name: String): String =
    model.text(name) + "/" + model.text("manifestDigest")

private fun adminModelFailure(session: AdminSession, error: Exception): String = when (error.serverCode) {
    "CONNECTION_BUSY" -> session.adminText("settingsConnections.localInference.chatgpt.modelBusy")
    "CHOICE_CONFLICT", "MODEL_CHANGED" ->
        session.adminText("settingsConnections.localInference.chatgpt.modelChanged")
    "POLICY_DENIED" -> session.adminText("settingsConnections.localInference.chatgpt.modelDenied")
    else -> session.adminText("settingsConnections.localInference.chatgpt.modelFailed")
}

/** Which model of a ChatGPT connection the person's own agents use. */
@Composable
private fun AdminChatgptModel(session: AdminSession, host: JSONObject, parent: PageActions) {
    var choosing by remember { mutableStateOf(false) }
    val choice = host.optJSONObject("modelChoice")
    val models = host.rows("models")
    val selected = choice?.let { adminModelValue(it, "modelName") }
    val offered = models.any { adminModelValue(it, "name") == selected }
    val disabled = parent.busy != null || host.text("availability") != "online" ||
        host.optBoolean("paused") || models.isEmpty()
    val title = session.adminText("settingsConnections.localInference.chatgpt.model")

    if (choice != null && !offered) {
        NessiePageMargin {
            NessieNotice(
                session.adminText(
                    "settingsConnections.localInference.chatgpt.modelUnavailable",
                    "model" to choice.text("displayName")),
                tone = NessieTone.Warning)
        }
    }
    NessieSection(footer = session.adminText("settingsConnections.localInference.chatgpt.modelHelp")) {
        NessieListRow(
            title,
            subtitle = choice?.text("displayName")
                ?: session.adminText("settingsConnections.localInference.chatgpt.chooseModel"),
            accessory = if (disabled) null else NessieRowAccessory.Chevron,
            onClick = if (disabled) null else ({ choosing = true }))
    }
    NessieSelectSheet(
        title, choosing, { choosing = false },
        models.map {
            NessieOption(adminModelValue(it, "name"), it.text("displayName").ifEmpty { it.text("name") })
        },
        title, selected,
    ) { value ->
        val model = models.firstOrNull { adminModelValue(it, "name") == value }
        if (model != null && !disabled) {
            parent.submitRecovering(host.id, { error ->
                if (error.serverCode == "CHOICE_CONFLICT" || error.serverCode == "MODEL_CHANGED") {
                    parent.refresh()
                }
                adminModelFailure(session, error)
            }) {
                val body = JSONObject().put("expectedRevision", choice?.optInt("revision") ?: 0)
                    .put("modelName", model.text("name")).put("manifestDigest", model.text("manifestDigest"))
                session.put("$ADMIN_HOST_PATH/${segment(host.id)}/chatgpt-model", body)
                parent.refresh()
            }
        }
    }
}
