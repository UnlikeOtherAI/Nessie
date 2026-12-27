package works.nessie.chat

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.text.input.KeyboardType
import org.json.JSONObject
import works.nessie.ui.*

private const val LARGEST_CONTEXT = 1_000_000

/** What it means that an agent answers through somebody's own computer or plan, and what that still needs. */
@Composable
internal fun AdminAgentLocalModel(form: AdminAgentForm, option: AdminAgentOption) {
    if (!option.usesComputer) return
    val session = form.session
    val role = when {
        option.source == "personal_plan" -> "chatgpt"
        option.cli.isEmpty() -> "local_weights"
        else -> "local_cli"
    }
    AdminAgentLoad(session, "/api/v1/inference/local/hosts", quiet = true) { answer ->
        val host = answer.obj("data").rows("hosts")
            .firstOrNull { it.id == option.key.host && it.text("role") == role }
        AdminAgentStack {
            Sharing(form, option, host ?: JSONObject())
            hostWarning(session, option, host)?.let { AdminAgentNote(it, tone = NessieTone.Warning) }
        }
    }
    if (option.needsContext && !option.disabled && (!form.modelOnly || form.agent != null)) {
        key(option.key) { ContextWindow(form, option) }
    }
}

private fun computer(option: AdminAgentOption, host: JSONObject): String =
    option.computer.ifEmpty { host.text("displayLabel") }

@Composable
private fun Sharing(form: AdminAgentForm, option: AdminAgentOption, host: JSONObject) {
    val session = form.session
    val id = host.text("executorId")
    val label = host.text("displayLabel")
    val engine = AdminAgentCli.of(option.cli)
    if (option.source == "personal_plan") {
        AdminAgentNote(session.adminText("settingsConnections.localInference.personalPlanDisclosure"))
        NessieSection {
            NessieListRow(
                session.adminText("settingsConnections.localInference.manageChatgptUsage"),
                subtitle = session.adminText("settingsConnections.localInference.usingChatgptPlan"),
                leading = NessieRowLeading.Icon(NessieIconName.Credits), accessory = NessieRowAccessory.Chevron,
                onClick = { session.openExternal("https://chatgpt.com/settings/usage") },
            )
            if (id.isNotEmpty()) NessieListRow(
                label, leading = NessieRowLeading.Icon(NessieIconName.Computer),
                accessory = NessieRowAccessory.Chevron,
                onClick = { session.open("/admin/computers/" + segment(id)) },
            )
        }
    } else if (engine != null) {
        val words = engine.words(computer(option, host))
        AdminAgentNote(
            when {
                option.teamCodex -> session.adminText("settingsConnections.localInference.teamShare.codex", *words)
                form.teamAgent && option.ownCodex ->
                    session.adminText("settingsConnections.localInference.teamShare.own", *words)
                else -> session.adminText("settingsConnections.localInference.cli.disclosure", *words)
            },
        )
    } else if (form.teamAgent && !form.modelOnly && id.isNotEmpty()) {
        val name = "computer" to label
        if (host.optBoolean("sharedWithTeam")) {
            AdminAgentNote(session.adminText("settingsConnections.localInference.teamShare.shared", name))
        } else {
            AdminAgentNote(session.adminText("settingsConnections.localInference.teamShare.notShared", name)) {
                NessieButton(
                    session.adminText("settingsConnections.localInference.teamShare.share", name),
                    { session.open("/admin/computers/" + segment(id) + "?tab=people") },
                    size = NessieButtonSize.Compact,
                )
            }
        }
    }
}

/** Nothing while the computer still offers this model. */
private fun hostWarning(session: AdminSession, option: AdminAgentOption, host: JSONObject?): String? {
    val gone = host?.let { withdrawn(session, option, it) }
    if (host != null && gone == null && option.key.digest.isNotEmpty()) return null
    if (option.source == "personal_plan") {
        return session.adminText("settingsConnections.localInference.personalPlanUnavailable")
    }
    return gone ?: session.adminText("settingsConnections.localInference.binding.modelUnavailable")
}

/** Why a coding program on the computer stopped answering. */
private fun withdrawn(session: AdminSession, option: AdminAgentOption, host: JSONObject): String? {
    val cli = host.obj("cli")
    val words = AdminAgentCli.of(cli.text("engine"))?.words(computer(option, host)) ?: return null
    val reason = cli.text("withdrawnReason")
    val signedOut = host.rows("models").any { it.text("cliEngineState") == "signed_out" }
    return when {
        reason == "switched_off" ->
            session.adminText("settingsConnections.localInference.cli.switchedOff", *words)
        reason == "signed_out" || signedOut ->
            session.adminText("settingsConnections.localInference.cli.signedOut", *words)
        reason == "not_installed" ->
            session.adminText("settingsConnections.localInference.cli.notInstalled", *words)
        else -> null
    }
}

/** How much a local model can hold, entered by a person when its computer does not say. */
@Composable
private fun ContextWindow(form: AdminAgentForm, option: AdminAgentOption) {
    val session = form.session
    val actions = rememberAdminAgentActions(session)
    var editing by remember { mutableStateOf(false) }
    var value by remember { mutableStateOf("") }
    val entered = option.context.takeIf { option.contextSource == "entered" }
    val tokens = value.trim().toIntOrNull()?.takeIf { it in 1..LARGEST_CONTEXT }
    if (entered != null && !editing) {
        NessieSection {
            NessieListRow(
                session.adminText("settingsConnections.localInference.context.change"),
                subtitle = session.adminText(
                    "settingsConnections.localInference.context.entered",
                    "tokens" to session.agentWords.number(entered),
                ),
                leading = NessieRowLeading.Icon(NessieIconName.Pencil), accessory = NessieRowAccessory.Chevron,
                onClick = {
                    value = entered.toString()
                    editing = true
                },
            )
        }
        return
    }
    AdminAgentNote(
        if (entered == null) session.adminText("settingsConnections.localInference.context.missing")
        else session.adminText("settingsConnections.localInference.context.edit"),
        tone = NessieTone.Warning,
    )
    val invalid = value.isNotEmpty() && tokens == null
    AdminAgentField(
        session.adminText("settingsConnections.localInference.context.label"),
        error = if (invalid) session.adminText("settingsConnections.localInference.context.invalid") else null,
    ) {
        NessieTextField(
            value, {
                value = it
                actions.clear()
            }, "32768", hasError = invalid, enabled = actions.busy == null,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
        )
    }
    AdminAgentProblem(actions)
    AdminAgentButton(
        session.adminText("settingsConnections.localInference.context.save"), busy = actions.busy != null,
        enabled = tokens != null && option.key.host.isNotEmpty(),
    ) {
        if (tokens == null) return@AdminAgentButton
        actions.run("context", session.adminText("settingsConnections.localInference.context.failed")) {
            session.put(
                "/api/v1/inference/local/hosts/" + segment(option.key.host) + "/model-context",
                agentBody("contextTokens" to tokens, "modelName" to option.key.model),
            )
            form.entered(option.key, tokens)
            editing = false
        }
    }
}
