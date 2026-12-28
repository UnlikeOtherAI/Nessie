package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import org.json.JSONObject
import works.nessie.ui.*

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import java.util.UUID

/** What the person has typed and chosen, kept while the computer's offer is read again. */
private class DevStartForm {
    var folder by mutableStateOf("")
    var agent by mutableStateOf("")
    var path by mutableStateOf("")
    var prompt by mutableStateOf("")
    var model by mutableStateOf("")
    var effort by mutableStateOf("")
    var attempt by mutableStateOf<JSONObject?>(null)
    var status by mutableStateOf(JSONObject())
    var sendError by mutableStateOf<String?>(null)

    val state get() = status.text("state")
    val editable get() = attempt == null || state == "unavailable" || sendError == "newSession.sendRefused" ||
        state == "refused" && status.text("code") != "outcome_unknown"
}

/** Dev's New session on one computer. Only the pairing owner is answered; the start is followed until the
 * session exists, and every refusal is said here. */
@Composable
internal fun DevStart(session: PageSession, machine: String) {
    val base = "/api/v1/executors/${segment(machine)}/coding-sessions"
    val actions = rememberActions()
    val form = remember(machine) { DevStartForm() }
    var expanded by remember(machine) { mutableStateOf(false) }
    var computer by remember(machine) { mutableStateOf("") }
    val pending = form.state in setOf("waiting_approval", "starting")
    fun receive(result: JSONObject) {
        form.status = result
        if (devStartModelRefused(result)) actions.refresh()
        if (form.state != "started") return
        expanded = false
        form.attempt = null
        form.status = JSONObject()
        form.path = ""
        form.prompt = ""
        session.open("/dev/${segment(machine)}/${segment(result.text("sessionId"))}")
    }
    fun send(body: JSONObject) {
        form.attempt = body
        form.status = JSONObject()
        form.sendError = null
        actions.submitRecovering(body.text("id"), { error ->
            val code = (error as? PageFailure)?.code?.removePrefix("HTTP_")?.toIntOrNull() ?: 0
            val refused = code in 400..499 && code != 408 && code != 429
            form.sendError = if (refused) "newSession.sendRefused" else "newSession.sendFailed"
            // What the computer offers may have moved: read it again.
            actions.refresh()
            session.dev(form.sendError.orEmpty())
        }) { receive(session.post("$base/starts", body)) }
    }
    LaunchedEffect(pending, form.status.id, LocalGrantRevision.current) {
        while (pending && session.active()) {
            delay(1_500L)
            try { receive(session.get("$base/starts/${segment(form.status.id)}")) }
            catch (cancelled: CancellationException) { throw cancelled }
            catch (error: Exception) { if (error.accessLost) break }
        }
    }
    LaunchedEffect(machine) {
        try {
            computer = session.page("/api/v1/executors").rows("data")
                .firstOrNull { it.id == machine }?.text("label").orEmpty()
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (error: Exception) { computer = "" }
    }
    val read = devRead(session, "$base/start-options", actions) { 20_000L }
    // Anyone but the owner is told the computer does not exist: no doorway, no error.
    if (read.accessLost) return
    DevReadResult(session, read, actions, "newSession.optionsFailed") { data ->
        val unavailable = data.text("unavailable")
        if (unavailable.isNotEmpty() && !expanded) {
            NessieNotice(session.devWord("newSession.unavailable", unavailable))
            return@DevReadResult
        }
        NessieButton(session.dev("newSession.action"), onClick = {
            if (form.folder.isEmpty()) form.folder = data.cardStrings("rootNames").firstOrNull().orEmpty()
            if (form.agent.isEmpty()) {
                form.agent = DevStartChoices.offered(data.optJSONObject("modelCatalog")).firstOrNull() ?: "codex"
            }
            expanded = !expanded
        })
        if (expanded) DevStartFields(session, machine, computer, data, form, actions.busy != null,
            read.failed, ::send)
    }
}

@Composable
private fun DevStartFields(
    session: PageSession, machine: String, computer: String, data: JSONObject, form: DevStartForm,
    sending: Boolean, stale: Boolean, send: (JSONObject) -> Unit,
) {
    val roots = data.cardStrings("rootNames")
    val root = form.attempt?.takeUnless { form.editable }?.text("root") ?: form.folder
    val missing = root !in roots
    val unavailable = data.text("unavailable")
    val choices = DevStartChoices(data.optJSONObject("modelCatalog"), form.agent, form.model, form.effort)
    val busy = sending || form.state == "starting"
    val editable = form.editable
    NessieCard {
        NessieNotice(session.dev("newSession.description", "computer" to computer))
        if (choices.showChoices) DevStartModels(session, choices, form)
        if (editable && unavailable.isNotEmpty()) {
            NessieNotice(session.devWord("newSession.unavailable", unavailable))
        } else if (editable && missing) {
            NessieNotice(session.dev("newSession.refused.coding_session_root_unknown", "folder" to root),
                tone = NessieTone.Warning)
        }
        val folders = if (missing && !editable) listOf(root) else roots
        DevChoice(session.dev("newSession.folder"), root, folders.map { it to it }, editable && roots.isNotEmpty()) {
            form.folder = it
        }
        val pathLabel = session.dev("newSession.path")
        val promptLabel = session.dev("newSession.prompt")
        NessieSectionHeader(pathLabel)
        NessieTextField(form.path, { form.path = it }, session.dev("newSession.pathPlaceholder"),
            modifier = Modifier.semantics { contentDescription = pathLabel }, enabled = editable)
        NessieText(session.dev("newSession.pathHint", "folder" to root), role = NessieTextRole.Footnote)
        NessieSectionHeader(promptLabel)
        NessieTextArea(form.prompt, { form.prompt = it.take(32_000) }, session.dev("newSession.promptPlaceholder"),
            modifier = Modifier.semantics { contentDescription = promptLabel }, minLines = 4, enabled = editable)
        if (busy) NessieNotice(session.dev("newSession.starting", "computer" to computer))
        DevStartOutcome(session, machine, root, form)
        val attempt = form.attempt
        if (form.sendError == "newSession.sendFailed" && attempt != null) {
            NessieButton(session.dev("newSession.retry"), enabled = !busy, onClick = { send(attempt) })
        } else if (editable) {
            val ready = !busy && !stale && !data.optBoolean("restored") && !missing && unavailable.isEmpty()
            NessieButton(session.dev("newSession.start"),
                enabled = ready && computer.isNotEmpty() && !choices.invalid && form.prompt.isNotBlank(),
                onClick = { send(devStartBody(session, computer, root, choices, form)) })
        }
    }
}

private fun devStartBody(
    session: PageSession, computer: String, root: String, choices: DevStartChoices, form: DevStartForm,
): JSONObject {
    val path = form.path.trim()
    val prompt = form.prompt.trim()
    val message = session.dev("newSession.message", "agent" to DevStartChoices.name(choices.provider),
        "computer" to computer, "folder" to if (path.isEmpty()) root else "$root/$path", "prompt" to prompt)
    val body = cardJson("id" to UUID.randomUUID().toString(), "root" to root, "prompt" to prompt,
        "message" to message)
    if (path.isNotEmpty()) body.put("path", path)
    if (choices.hasCatalog) body.put("agent", choices.provider)
    if (form.model.isNotEmpty()) body.put("model", form.model)
    if (form.effort.isNotEmpty()) body.put("effort", form.effort)
    return body
}

@Composable
private fun DevStartModels(session: PageSession, choices: DevStartChoices, form: DevStartForm) {
    val editable = form.editable
    val default = "" to session.dev("newSession.providerDefault")
    if (choices.providers.size > 1 || choices.providerMissing) {
        val providers = if (editable) choices.providers else listOf(choices.provider)
        DevChoice(session.dev("newSession.codingAgent"), choices.provider,
            providers.map { it to DevStartChoices.name(it) }, editable) {
            form.agent = it
            form.model = ""
            form.effort = ""
        }
        if (choices.providerMissing && editable) {
            NessieNotice(session.dev("newSession.agentMissing", "agent" to DevStartChoices.name(choices.provider)),
                tone = NessieTone.Warning)
        }
    }
    val rows = choices.models.filter { it.id != "default" && (it.optBoolean("selectable") || it.id != form.model) }
    val chosen = if (form.model.isNotEmpty() && choices.selected == null) listOf(form.model to form.model)
        else emptyList()
    DevChoice(session.dev("newSession.model"), form.model, chosen + default + rows.map {
        val name = it.text("displayName")
        it.id to if (it.optBoolean("selectable")) name
            else session.dev("newSession.modelRestricted", "model" to name)
    }, editable && choices.listed == "listed") { id ->
        if (rows.none { it.id == id && !it.optBoolean("selectable") }) {
            form.model = id
            form.effort = ""
        }
    }
    val about = choices.selected?.text("description").orEmpty()
    if (about.isNotEmpty()) NessieListRow(title = about, subtitleLines = 4)
    if (choices.invalid && !choices.providerMissing && editable) {
        NessieNotice(session.dev(choices.invalidKey), tone = NessieTone.Warning)
    }
    if (choices.efforts.isNotEmpty() || form.effort.isNotEmpty()) {
        val levels = (choices.efforts + form.effort).filter { it.isNotEmpty() }.distinct()
        DevChoice(session.dev("newSession.effort"), form.effort,
            listOf(default) + levels.map { it to session.devWord("newSession.efforts", it) }, editable) {
            form.effort = it
        }
    }
}

@Composable
private fun DevStartOutcome(session: PageSession, machine: String, root: String, form: DevStartForm) {
    if (form.state == "waiting_approval") {
        NessieNotice(session.dev("newSession.waitingApproval"), tone = NessieTone.Warning)
    }
    devStartRefusal(session, form.status, form.attempt, root)?.let {
        NessieNotice(it, tone = NessieTone.Danger)
    }
    form.sendError?.let { NessieNotice(session.dev(it), tone = NessieTone.Danger) }
    if (form.state == "unavailable" && form.status.text("reason") == "assistant_no_access") {
        CardLink(session, session.dev("newSession.openAgents"), "/admin/computers/${segment(machine)}?tab=agents")
    }
    val channel = form.status.text("channelId")
    if (channel.isNotEmpty()) {
        CardLink(session, session.dev("newSession.openConversation"), "/channels/${segment(channel)}")
    }
}
