package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import works.nessie.ui.*

@Composable
internal fun RecordAssignedContacts(
    session: PageSession, actions: PageActions, scope: ClientsRecordScope, id: String, role: String,
) {
    if (role !in listOf("person", "business", "location")) return
    val path = clientsQuery("$CLIENTS_API/contact-assignments", "kind" to role, "teamId" to scope.team,
        "provider" to scope.provider, "objectId" to scope.objectId, "recordId" to id)
    val read = readPage(session.route.owner to path, actions.version) {
        val responses = session.get(path).rows("identities")
        responses.map { it.text("contactId") }.filter { segment(it).isNotEmpty() }.distinct().mapNotNull { contactId ->
            val response = session.get(contactApi(contactId))
            response.obj("contact").takeIf {
                response.text("status") == "ready" && it.id == contactId && it.text("teamId") == scope.team
            }
        }
    }
    ClientsRead(session, read, actions, session.contacts("contacts.loadFailed")) { contacts ->
        contacts.forEach { contact ->
            key(contact.id) {
                var open by remember { mutableStateOf(session.clientsParam("review").isNotEmpty()) }
                var unlink by remember { mutableStateOf(false) }
                PageButton(contact.clientsLabel()) { open = !open }
                if (open) {
                    ContactDetails(session, actions, contact, linked = true)
                    if (contact.optBoolean("canAct") && contact.obj("recordLink").text("status") == "ready") {
                        val label = session.contacts("assignment.unlink")
                        PageButton(label, actions.busy == null) { unlink = true }
                        NessieConfirm(unlink, label, label, session.copy("Cancel"), onConfirm = {
                            actions.submit("unlink-contact", session.contacts("contacts.loadFailed")) {
                                session.clientsWrite(contactApi(contact.id) + "/record-link", "DELETE",
                                    clientsBody("unlink" to true))
                                actions.refresh()
                            }
                        }, onDismiss = { unlink = false })
                    }
                }
            }
        }
    }
}

@Composable
internal fun RecordStageSettings(
    session: PageSession, actions: PageActions, scope: ClientsRecordScope, schema: JSONObject,
) {
    val field = schema.rows("fields").firstOrNull {
        it.text("key") in listOf("lifecycle_stage", "lifecyclestage") && it.text("type") == "select" &&
            it.obj("config").optBoolean("optionsEditable", true)
    } ?: return
    if (!schema.optBoolean("canConfigure")) return
    var editing by remember(scope, field.text("key")) { mutableStateOf(false) }
    PageButton(session.records("lifecycle.edit")) { editing = true }
    NessieSheet(title = session.records("lifecycle.edit"), isPresented = editing,
        onClose = { if (actions.busy == null) editing = false }) {
        var options by remember { mutableStateOf(field.rows("options")) }
        var outcome by remember { mutableStateOf<JSONObject?>(null) }
        val icons = listOf("signpost", "flag", "star", "user", "users", "handshake", "heart", "check",
            "circle-check", "bolt", "seedling", "trophy", "briefcase", "clock", "archive", "tag")
        fun save(token: String = "") {
            actions.submit("record-stages", session.records("fields.loadFailed")) {
                val answer = if (token.isNotEmpty()) session.post(scope.base + "/continue",
                    clientsBody("continuation" to token, "confirmed" to true))
                else {
                    val definition = JSONObject()
                    listOf("key", "label", "description", "type", "multiple").forEach { key ->
                        field.opt(key)?.let { definition.put(key, it) }
                    }
                    definition.put("options", JSONArray(options))
                    session.clientsWrite(scope.base + "/fields/" + segment(field.text("key")), "PUT",
                        clientsBody("authorityVersion" to schema.text("authorityVersion"),
                            "schemaVersion" to schema.text("schemaVersion"), "field" to definition))
                }
                outcome = answer
                if (answer.text("state") == "done") { editing = false; actions.refresh() }
            }
        }
        val result = outcome
        if (result != null) RecordOutcome(session, actions, result) { save(it) }
        else {
            options.forEachIndexed { index, option ->
                key(option.opt("value")) {
                    fun edit(member: String, value: String) {
                        val row = JSONObject(option.toString())
                        if (member != "label" && value.isEmpty()) row.remove(member) else row.put(member, value)
                        options = options.toMutableList().apply { set(index, row) }
                    }
                    ClientsField(session.records("fields.label"), option.text("label")) { edit("label", it) }
                    ClientsField(session.copy.text("ClientsRecords", "lifecycle.colourFor", "name" to option.clientsLabel()),
                        option.text("color")) { edit("color", it) }
                    ClientsPicker(session.records("lifecycle.chooseIcon"), option.text("icon"),
                        listOf("" to session.records("profiles.clear")) +
                            icons.map { it to session.records("lifecycle.icons.$it") }) { edit("icon", it) }
                    PageButton(session.records("fields.remove")) { options = options.filterIndexed { i, _ -> i != index } }
                }
            }
            PageButton(session.records("lifecycle.add"), options.size < 30) {
                options = options + clientsBody("value" to ("stage_" + UUID.randomUUID().toString().replace("-", "")),
                    "label" to session.records("lifecycle.newName"), "icon" to "signpost")
            }
            val valid = options.isNotEmpty() && options.all {
                val color = it.text("color")
                it.text("label").isNotBlank() && it.text("label").length <= 120 &&
                    (color.isEmpty() || color.matches(Regex("#[0-9a-fA-F]{6}")))
            }
            PageButton(session.records("fields.save"), valid && actions.busy == null) { save() }
        }
    }
}
