package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import java.util.UUID

@Composable
internal fun DevStart(session: PageSession, machine: String) {
    val base = "/api/v1/executors/${segment(machine)}/coding-sessions"
    val actions = rememberActions()
    var expanded by remember { mutableStateOf(false) }
    var attempt by remember { mutableStateOf<Pair<String, String>?>(null) }
    var status by remember { mutableStateOf(JSONObject()) }
    val state = status.text("state")
    val pending = state in setOf("waiting_approval", "starting")
    val locked = pending || actions.busy != null
    fun receive(result: JSONObject) {
        status = result
        when (result.text("state")) {
            "started" -> session.open("/dev/${segment(machine)}/${segment(result.text("sessionId"))}")
            "refused", "unavailable" -> attempt = null
        }
    }
    LaunchedEffect(pending, status.id, LocalGrantRevision.current) {
        while (pending && session.active()) {
            delay(2_000L)
            try { receive(session.get("$base/starts/${segment(status.id)}")) }
            catch (cancelled: CancellationException) { throw cancelled }
            catch (error: Exception) { if (error.accessLost) break }
        }
    }
    NessieButton(session.dev("newSession.action"), onClick = { expanded = !expanded })
    if (!expanded) return
    val read = devRead(session, "$base/start-options", actions) { 20_000L }
    NessieCard {
        actions.error?.let { NessieNotice(it) }
        if (pending) {
            NessieNotice(session.dev(if (state == "starting") "newSession.starting" else "newSession.waitingApproval"))
            CardLink(session, session.dev("newSession.openConversation"), "/channels/${segment(status.text("channelId"))}")
        }
        if (state == "refused") NessieNotice(session.dev("newSession.refused.other"))
        if (state == "unavailable") NessieNotice(session.devWord("newSession.unavailable", status.text("reason")))
        DevReadResult(session, read, actions, "machines.loadError") { data ->
            val unavailable = data.text("unavailable")
            if (unavailable.isNotEmpty()) {
                NessieNotice(session.devWord("newSession.unavailable", unavailable))
                return@DevReadResult
            }
            val roots = data.cardStrings("rootNames")
            var selected by remember { mutableStateOf("") }
            val root = selected.takeIf { it in roots } ?: roots.firstOrNull().orEmpty()
            var agent by remember { mutableStateOf("codex") }
            var model by remember(agent) { mutableStateOf("") }
            var effort by remember(model) { mutableStateOf("") }
            var path by remember { mutableStateOf("") }
            var prompt by remember { mutableStateOf("") }
            val models = data.obj("modelCatalog").obj("providers").obj(agent).rows("models").filter { it.optBoolean("selectable") }
            val efforts = models.find { it.id == model }?.rows("efforts").orEmpty().map { it.text("level") }
            val default = "" to session.dev("newSession.providerDefault")
            DevChoice(session.dev("newSession.folder"), root, roots.map { it to it }, !locked) { selected = it }
            NessieTextField(path, { if (!locked) path = it }, session.dev("newSession.pathPlaceholder"))
            DevChoice(session.dev("newSession.codingAgent"), agent, listOf("codex" to "Codex", "claude" to "Claude"), !locked) { agent = it }
            if (models.isNotEmpty()) DevChoice(session.dev("newSession.model"), model,
                listOf(default) + models.map { it.id to it.text("displayName") }, !locked) { model = it }
            if (efforts.isNotEmpty()) DevChoice(session.dev("newSession.effort"), effort,
                listOf(default) + efforts.map { it to it }, !locked) { effort = it }
            NessieTextField(prompt, { if (!locked) prompt = it }, session.dev("newSession.promptPlaceholder"))
            NessieButton(session.dev("newSession.start"), enabled = !locked && !data.optBoolean("restored") && !read.failed &&
                root.isNotBlank() && prompt.isNotBlank() && prompt.length <= 32_000, onClick = {
                val message = session.dev("newSession.message", "agent" to agent, "folder" to root,
                    "computer" to machine, "prompt" to prompt)
                val body = cardJson("message" to message, "prompt" to prompt, "root" to root, "agent" to agent)
                if (path.isNotBlank()) body.put("path", path)
                if (model.isNotBlank()) body.put("model", model)
                if (effort.isNotBlank()) body.put("effort", effort)
                val content = body.toString()
                val id = attempt?.takeIf { it.first == content }?.second ?: UUID.randomUUID().toString()
                attempt = content to id
                actions.submit(id, session.dev("newSession.sendFailed")) {
                    receive(session.post("$base/starts", body.put("id", id)))
                }
            })
        }
    }
}
