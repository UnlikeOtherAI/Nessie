package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import works.nessie.ui.*

/** What the picker shows for a stage with no colour of its own; nothing is stored until one is chosen. */
private const val UNSET_STAGE_COLOUR = "#829b9e"

@Composable
internal fun RecordAssignedContacts(
    session: PageSession, actions: PageActions, read: Read<RecordContacts>, role: String, reviewing: Int,
) {
    if (role !in listOf("person", "business", "location")) return
    ClientsRead(session, read, actions, session.contacts("contacts.loadFailed")) { person ->
        if (role == "person" && person.contacts.isEmpty()) {
            PageNote(session.records("person.noIdentities"))
            ClientsLink(session.records("person.unlinkedDoorway")) { session.open("/comms/customers?view=unlinked") }
        }
        person.contacts.forEachIndexed { index, contact ->
            key(contact.id) {
                var open by remember { mutableStateOf(index == 0 && session.clientsParam("review").isNotEmpty()) }
                var unlink by remember { mutableStateOf(false) }
                LaunchedEffect(reviewing) { if (reviewing > 0 && index == 0) open = true }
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
        // The CRM versions the next write is judged against, read again after somebody else changed the stages.
        var versions by remember { mutableStateOf(schema) }
        var elsewhere by remember { mutableStateOf(false) }
        val icons = listOf("signpost", "flag", "star", "user", "users", "handshake", "heart", "check",
            "circle-check", "bolt", "seedling", "trophy", "briefcase", "clock", "archive", "tag")
        fun save(token: String = "") {
            actions.submitRecovering("record-stages", { session.recordsFailure(it) }) {
                elsewhere = false
                val answer = if (token.isNotEmpty()) session.post(scope.base + "/continue",
                    clientsBody("continuation" to token, "confirmed" to true))
                else {
                    val definition = JSONObject()
                    listOf("key", "label", "description", "type", "multiple").forEach { key ->
                        field.opt(key)?.let { definition.put(key, it) }
                    }
                    definition.put("options", JSONArray(options))
                    try {
                        session.clientsWrite(scope.base + "/fields/" + segment(field.text("key")), "PUT",
                            clientsBody("authorityVersion" to versions.text("authorityVersion"),
                                "schemaVersion" to versions.text("schemaVersion"), "field" to definition))
                    } catch (refused: PageFailure) {
                        val stale = listOf("CRM_AUTHORITY_CHANGED", "CRM_SCHEMA_CHANGED")
                        if (refused.detail?.text("code") !in stale) throw refused
                        // Somebody else changed them first: show what the CRM holds now rather than overwrite it.
                        val live = withContext(PageReadMode(forceNetwork = true)) {
                            session.get(scope.base + "/schema")
                        }
                        versions = live
                        live.rows("fields").firstOrNull { it.text("key") == field.text("key") }
                            ?.let { options = it.rows("options") }
                        elsewhere = true
                        throw refused
                    }
                }
                outcome = answer
                if (answer.text("state") == "done") { editing = false; actions.refresh() }
            }
        }
        val result = outcome
        if (result != null) RecordOutcome(session, actions, result) { save(it) }
        else {
            PageNote(session.records("lifecycle.help"))
            actions.error?.let { PageNote(it) }
            if (elsewhere) PageNote(session.records("lifecycle.updatedElsewhere"))
            options.forEachIndexed { index, option ->
                key(option.opt("value")) {
                    fun edit(member: String, value: String) {
                        val row = JSONObject(option.toString())
                        if (member != "label" && value.isEmpty()) row.remove(member) else row.put(member, value)
                        options = options.toMutableList().apply { set(index, row) }
                    }
                    ClientsField(session.records("fields.label"), option.text("label")) { edit("label", it) }
                    NessiePageMargin {
                        NessieColorPicker(
                            session.copy.text("ClientsRecords", "lifecycle.colourFor", "name" to option.clientsLabel()),
                            option.text("color").ifEmpty { UNSET_STAGE_COLOUR },
                            { edit("color", it) },
                        )
                    }
                    ClientsStageMarkPicker(session.records("lifecycle.chooseIcon"), option.text("icon"),
                        (listOf("") + icons).map { icon ->
                            ClientsStageOption(icon,
                                if (icon.isEmpty()) session.records("profiles.clear")
                                else session.records("lifecycle.icons.$icon"),
                                clientsStage(option.text("value"), icon = icon, color = option.text("color")))
                        }) { edit("icon", it) }
                    PageButton(session.records("fields.remove")) { options = options.filterIndexed { i, _ -> i != index } }
                }
            }
            PageButton(session.records("lifecycle.add"), options.size < 30) {
                options = options + clientsBody("value" to ("stage_" + UUID.randomUUID().toString().replace("-", "")),
                    "label" to session.records("lifecycle.newName"), "icon" to "signpost")
            }
            val valid = options.isNotEmpty() && options.size <= 30 && options.all {
                val color = it.text("color")
                it.text("label").isNotBlank() && it.text("label").length <= 120 &&
                    (color.isEmpty() || color.matches(Regex("#[0-9a-fA-F]{6}")))
            }
            if (!valid) PageNote(session.records("lifecycle.invalid"))
            PageButton(session.records("fields.save"), valid && actions.busy == null) { save() }
        }
    }
}
