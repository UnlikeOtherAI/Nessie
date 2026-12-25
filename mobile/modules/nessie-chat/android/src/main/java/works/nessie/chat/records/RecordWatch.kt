package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun RecordWatch(
    session: PageSession, actions: PageActions, scope: ClientsRecordScope, schema: JSONObject, id: String,
) {
    var showing by remember(id) { mutableStateOf(false) }
    val path = "$CLIENTS_API/crm-profiles/" + scope.identity + "/records/" + segment(id) + "/watch"
    val current = readPage(session.route.owner to "$path#button", actions.version) { session.get(path) }
    val state = current.value?.obj("watch") ?: JSONObject()
    PageButton(session.records(when {
        !state.optBoolean("enabled") -> "watch.open"
        state.text("health") in listOf("ok", "") -> "watch.watching"
        else -> "watch.needsAttention"
    })) { showing = true }
    NessieSheet(title = session.records("watch.title"), isPresented = showing,
        onClose = { if (actions.busy == null) showing = false }) {
        var refusal by remember { mutableStateOf("") }
        var generation by remember { mutableStateOf(0) }
        val read = readPage(session.route.owner to path, actions.version) { session.get(path) }
        ClientsRead(session, read, actions, session.records("watch.loadFailed")) { result -> key(generation) {
            val watch = result.obj("watch")
            var level by remember { mutableStateOf(watch.text("level").ifEmpty { "any" }) }
            var criteria by remember { mutableStateOf(watch.text("criteria")) }
            var target by remember { mutableStateOf(watch.text("target").ifEmpty { "me" }) }
            var agent by remember { mutableStateOf(watch.text("agentId")) }
            val exists = result.optJSONObject("watch") != null
            val enabled = watch.optBoolean("enabled")
            if (exists) PageNote(session.records(if (enabled) "watch.health." + watch.text("health") else "watch.paused"))
            ClientsPicker(session.records("watch.changes"), level, listOf("any", "structure", "significant", "custom")
                .map { it to session.records("watch.levels.$it") }) { level = it }
            PageNote(session.records("watch.levelHelp.$level"))
            if (level == "custom") ClientsField(session.records("watch.criteria"), criteria) { criteria = it }
            ClientsPicker(session.records("watch.destination"), target, listOf("me" to session.records("watch.messageMe"),
                "agent" to session.records("watch.tellAgent"))) { target = it }
            PageNote(session.records(if (target == "me") "watch.messageHelp" else "watch.agentHelp"))
            val agents = readPage(Triple(session.route.owner, path, target), actions.version) {
                if (target != "agent") emptyList() else {
                    val allowed = session.get("$path/targets").optJSONArray("agentIds")
                    val ids = (0 until (allowed?.length() ?: 0)).mapNotNull { allowed?.optString(it) }.toSet()
                    session.page("/api/v1/agents").rows("data").filter {
                        it.text("agentKind") == "shared" && it.id in ids
                    }
                }
            }
            if (target == "agent") ClientsRead(session, agents, actions, session.records("watch.agentsFailed")) {
                if (it.isEmpty()) PageNote(session.records("watch.noAgents"))
                ClientsPicker(session.records("watch.agent"), agent, it.map { row -> row.id to row.clientsLabel() }) {
                    agent = it
                }
            }
            fun save(on: Boolean) {
                refusal = ""
                actions.submitRecovering("watch", { error ->
                    val code = (error as? PageFailure)?.detail?.text("code")
                    val changed = code in listOf("CRM_WATCH_CHANGED", "CRM_SCHEMA_CHANGED", "CRM_AUTHORITY_CHANGED")
                    refusal = session.records(if (changed) "watch.changedElsewhere" else "watch.saveFailed")
                    refusal
                }) {
                    val request = clientsBody("expectedRevision" to watch.opt("revision"), "enabled" to on,
                        "objectId" to scope.objectId)
                    if (on) {
                        request.put("level", level).put("criteria", criteria.trim()).put("target", target)
                            .put("agentId", if (target == "agent") agent else JSONObject.NULL)
                            .put("authorityVersion", schema.text("authorityVersion"))
                            .put("schemaVersion", schema.text("schemaVersion"))
                    } else listOf("level", "criteria", "target", "agentId").forEach {
                        request.put(it, watch.opt(it) ?: JSONObject.NULL)
                    }
                    session.clientsWrite(path, "PUT", request)
                    showing = false
                    actions.refresh()
                }
            }
            val valid = (level != "custom" || criteria.isNotBlank() && criteria.length <= 2000) &&
                (target != "agent" || agents.value.orEmpty().any { it.id == agent })
            PageButton(session.records(if (!exists) "watch.start" else if (enabled) "watch.save" else "watch.resume"),
                valid && actions.busy == null) { save(true) }
            if (enabled) PageButton(session.records("watch.pause"), actions.busy == null) { save(false) }
            if (refusal.isNotEmpty()) {
                PageNote(refusal)
                if (refusal == session.records("watch.changedElsewhere")) PageButton(session.records("watch.reload")) {
                    refusal = ""
                    generation++
                    actions.refresh()
                }
            }
        } }
    }
}
