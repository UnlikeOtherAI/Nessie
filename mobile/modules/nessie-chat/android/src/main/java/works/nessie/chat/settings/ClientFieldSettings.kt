package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import java.text.Normalizer
import works.nessie.ui.*

private fun PageSession.crmField(key: String) = clientSettings("commsCrm.fields.$key")

@Composable
internal fun ClientFieldSettings(session: PageSession, actions: PageActions) {
    val kind = session.uri.pathSegments.lastOrNull()?.takeIf { it in setOf("contacts", "businesses", "objects") }
    if (kind == null) {
        PageNote(session.records("detail.unavailable"))
        return
    }
    val read = readPage(session.route.owner to "crm-settings-authority", actions.version) {
        val authorities = session.get("$CLIENTS_API/crm-authorities")
        val authority = authorities.rows("authorities").firstOrNull { it.text("teamId") == session.route.team }
        val config = authorities.rows("teams").any { it.id == session.route.team && it.optBoolean("canConfigure") }
        val provider = authority?.text("provider").orEmpty()
        val catalog = if (segment(provider).isEmpty()) null else session.get("$CLIENTS_API/crm-profiles/" +
            segment(provider) + "/" + segment(session.route.team) + "/catalog").also {
            require(it.text("teamId") == session.route.team && it.text("provider") == provider)
        }
        Triple(provider, config, catalog)
    }
    ClientsRead(session, read, actions, session.crmField("loadFailed")) { (provider, canConfigure, catalog) ->
        if (catalog == null) {
            PageNote(session.clientSettings("commsCrm.create.noCrm"))
            if (canConfigure) ClientsLink(session.clientSettings("commsCrm.create.configure")) {
                session.open("/admin/apps/deep-crm")
            }
        } else {
            val objects = catalog.rows("objects")
            var selected by remember(session.route.owner) { mutableStateOf(session.clientsParam("object")) }
            if (kind == "objects") ClientsPicker(session.clientSettings("commsCrm.profiles.object"), selected,
                objects.map { it.id to it.clientsLabel() }) { selected = it }
            if (kind != "objects" || objects.any { it.id == selected && segment(selected).isNotEmpty() }) {
                val scope = ClientsRecordScope(kind, provider, session.route.team, if (kind == "objects") selected else "")
                key(scope) { ClientFieldList(session, actions, scope, catalog) }
            } else PageNote(session.clientSettings("commsCrm.profiles.chooseObject"))
        }
    }
}

private data class ClientFieldOperation(val field: JSONObject? = null, val archive: Boolean = false)

@Composable
private fun ClientFieldList(
    session: PageSession, actions: PageActions, scope: ClientsRecordScope, catalog: JSONObject,
) {
    val read = readPage(session.route.owner to scope.base, actions.version) {
        session.get(scope.base + "/schema").also { require(scope.accepts(it)) }
    }
    var query by remember { mutableStateOf("") }
    var edit by remember { mutableStateOf<ClientFieldOperation?>(null) }
    ClientsRead(session, read, actions, session.crmField("loadFailed")) { schema ->
        val configure = schema.optBoolean("canConfigure")
        if (configure) PageButton(session.crmField("add")) { edit = ClientFieldOperation() }
        else PageNote(session.crmField("adminRequired"))
        ClientsField(session.crmField("search"), query) { query = it }
        val fields = schema.rows("fields").filter { it.optBoolean("custom") &&
            it.clientsLabel().contains(query.trim(), ignoreCase = true) }
        if (fields.isEmpty()) PageNote(session.crmField("empty"))
        fields.forEach { field ->
            NessieListRow(title = field.clientsLabel(), subtitle = session.crmField("types." + field.text("type")))
            if (configure && field.optBoolean("archivable")) {
                if (field.text("type") != "unsupported") PageButton(session.crmField("edit")) {
                    edit = ClientFieldOperation(field)
                }
                PageButton(session.crmField("archive")) { edit = ClientFieldOperation(field, true) }
            }
        }
        edit?.let { operation ->
            val title = session.crmField(when {
                operation.archive -> "archive"
                operation.field != null -> "edit"
                else -> "add"
            })
            NessieSheet(title = title, isPresented = true, onClose = { if (actions.busy == null) edit = null }) {
                ClientFieldEdit(session, actions, scope, schema, catalog, operation) { edit = null; actions.refresh() }
            }
        }
    }
}

private data class ClientFieldOption(
    val value: String, val label: String, val original: JSONObject, val id: Int = nextChoice++,
) {
    val fresh get() = original.length() == 0
}

private var nextChoice = 0

private fun fieldSlug(label: String, limit: Int): String {
    val slug = Normalizer.normalize(label, Normalizer.Form.NFD).replace(Regex("\\p{M}"), "")
        .lowercase().replace(Regex("[^a-z0-9]+"), "_").trim('_')
    return (if (slug.firstOrNull()?.isDigit() == true) "f_$slug" else slug).take(limit).trimEnd('_')
}

@Composable
private fun ClientFieldEdit(
    session: PageSession, actions: PageActions, scope: ClientsRecordScope, schema: JSONObject,
    catalog: JSONObject, operation: ClientFieldOperation, close: () -> Unit,
) {
    val field = operation.field
    val initial = field ?: JSONObject()
    var label by remember { mutableStateOf(initial.text("label")) }
    var id by remember { mutableStateOf(initial.text("key")) }
    var customKey by remember { mutableStateOf(field != null) }
    var technical by remember { mutableStateOf(false) }
    var reconnect by remember { mutableStateOf(false) }
    var description by remember { mutableStateOf(initial.text("description")) }
    var type by remember { mutableStateOf(initial.text("type").ifEmpty { "text" }) }
    var multiple by remember { mutableStateOf(initial.optBoolean("multiple")) }
    var options by remember { mutableStateOf(initial.rows("options").map {
        ClientFieldOption(it.optString("value"), it.text("label"), it)
    }) }
    val existingTargets = initial.optJSONArray("targetObjectIds")
    var targets by remember { mutableStateOf((0 until (existingTargets?.length() ?: 0))
        .mapNotNull { existingTargets?.optString(it) }.toSet()) }
    var node by remember {
        mutableStateOf(initial.obj("config").optJSONObject("schema")?.let { SchemaNode.read(it) } ?: SchemaNode())
    }
    var base by remember { mutableStateOf(schema) }
    var outcome by remember { mutableStateOf<JSONObject?>(null) }
    var confirm by remember { mutableStateOf(false) }
    val deep = scope.provider == "deepcrm"
    val types = "text textarea number boolean date datetime email phone url select personal_name location currency hours decimal reference json"
        .split(' ').filter { if (deep) it !in listOf("textarea", "decimal") else it !in listOf("reference", "json") }
    val canRepeat = type !in listOf("hours", "json") &&
        (deep || type !in listOf("number", "boolean", "date", "datetime"))
    val duplicate = field == null && schema.rows("fields").any { it.text("key") == id }
    val changed = base.text("schemaVersion") != schema.text("schemaVersion") ||
        base.text("authorityVersion") != schema.text("authorityVersion")
    val writable = schema.optBoolean("canConfigure")
    val valid = id.matches(Regex("[a-z][a-z0-9_]{1,62}")) && label.isNotBlank() &&
        label.length <= (if (deep) 120 else 200)
    val saveTitle = session.crmField(if (operation.archive) "archive" else "save")
    fun submit(token: String = "") {
        reconnect = false
        actions.submitRecovering("crm-field", { error ->
            reconnect = (error as? PageFailure)?.detail?.text("code") == "CRM_UNAUTHORIZED"
            session.recordsFailure(error)
        }) {
            val suffix = if (field == null) "/fields" else "/fields/" + segment(initial.text("key"))
            val versions = clientsBody("schemaVersion" to base.text("schemaVersion"),
                "authorityVersion" to base.text("authorityVersion"))
            val response = try {
                when {
                    token.isNotEmpty() -> session.post(scope.base + "/continue",
                        clientsBody("continuation" to token, "confirmed" to true))
                    operation.archive -> session.post(scope.base + suffix + "/archive", versions.put("confirmed", true))
                    else -> {
                        val content = clientsBody("key" to id, "label" to label.trim(), "description" to description,
                            "type" to type, "multiple" to (canRepeat && multiple), "options" to JSONArray(
                                if (type == "select") options.map { option -> JSONObject(option.original.toString())
                                    .put("value", option.value).put("label", option.label.trim()) } else emptyList<JSONObject>()))
                        if (type == "reference") content.put("targetObjectIds", JSONArray(targets.toList()))
                        if (type == "json") content.put("config",
                            if (field == null) clientsBody("schema" to node.json()) else initial.obj("config"))
                        session.clientsWrite(scope.base + suffix, if (field == null) "POST" else "PUT",
                            versions.put("field", content))
                    }
                }
            } catch (failure: PageFailure) {
                actions.refresh()
                throw failure
            }
            outcome = response
            if (response.text("state") == "done") close()
        }
    }
    if (operation.archive) PageNote(session.crmField("archiveHelp"))
    else if (outcome == null) {
        ClientsField(session.crmField("label"), label) {
            label = it
            if (!customKey) id = fieldSlug(it, 63)
        }
        if (field == null) {
            ClientsPicker(session.crmField("type"), type, types.map { it to session.crmField("types.$it") }) {
                type = it
                multiple = false
            }
        } else {
            NessieListRow(session.crmField("type"), subtitle = session.crmField("types.$type"))
            PageNote(session.crmField("typeFixed"))
        }
        if (canRepeat) NessieSwitchRow(session.crmField("multipleLabel"), multiple, { multiple = it },
            lockedReason = if (field == null) null else session.crmField("typeFixed"))
        if (type == "select") {
            options.forEachIndexed { index, row ->
                key(row.id) {
                    val name = session.clientSettings("commsCrm.fields.optionLabel")
                        .replace("{{number}}", (index + 1).toString())
                    ClientsField(name, row.label) { value ->
                        // A new choice takes its key from its name; an existing one keeps the key records hold.
                        val key = if (!row.fresh) row.value else {
                            val used = options.filter { it.id != row.id }.map { it.value }.toSet()
                            val stem = fieldSlug(value, if (deep) 60 else 197).ifEmpty { "choice" }
                            generateSequence(1) { it + 1 }.map { if (it == 1) stem else "${stem}_$it" }
                                .first { it !in used }
                        }
                        options = options.map { if (it.id == row.id) row.copy(label = value, value = key) else it }
                    }
                    if (row.fresh) PageButton(session.crmField("remove")) {
                        options = options.filter { it.id != row.id }
                    }
                }
            }
            PageButton(session.crmField("addOption"), options.size < 200) {
                options = options + ClientFieldOption("", "", JSONObject())
            }
        }
        if (type == "reference") {
            PageNote(session.clientSettings("commsCrm.profiles.targetObjects"))
            catalog.rows("objects").forEach { objectRow ->
                NessieSwitchRow(objectRow.clientsLabel(), objectRow.id in targets, { enabled ->
                    targets = if (enabled && targets.size < 20) targets + objectRow.id
                        else if (!enabled) targets - objectRow.id else targets
                }, lockedReason = if (field == null) null else session.crmField("typeFixed"))
            }
        }
        if (type == "json") SchemaNodeEditor(session, node, 0, field == null) { node = it }
        ClientsField(session.crmField("description"), description) { description = it }
        PageNote(session.crmField("descriptionHelp"))
        NessieDisclosure(session.crmField("technical"), technical, { technical = it }) {
            if (field == null) {
                ClientsField(session.crmField("key"), id) { customKey = true; id = it }
                PageNote(session.crmField("keyHelp"))
            } else {
                NessieListRow(session.crmField("key"), subtitle = id)
                PageNote(session.crmField("keyFixed"))
            }
            if (type == "select" && options.isNotEmpty()) {
                PageNote(session.crmField("optionKeys").replace("{{keys}}", options.joinToString(", ") { it.value }))
            }
        }
        if (duplicate) PageNote(session.crmField("errors.CRM_FIELD_EXISTS"))
    }
    if (changed) {
        PageNote(session.clientSettings("common.autosave.conflict"))
        val current = schema.rows("fields").firstOrNull { it.text("key") == initial.text("key") }
        if (current != null) NessieListRow(title = current.clientsLabel(), subtitle = current.text("description"))
        PageButton(session.clientSettings("commsOutbox.history.reapply"), writable &&
            (field == null || current != null) && base.text("authorityBinding") == schema.text("authorityBinding")) {
            base = schema
            outcome = null
        }
    }
    if (reconnect) ClientsLink(session.crmField("reconnect")) { session.open("/admin/apps/deep-crm") }
    val currentOutcome = outcome
    if (currentOutcome != null) {
        val state = currentOutcome.text("state")
        PageNote(currentOutcome.text("message").ifEmpty { session.crmField("approvalRequired") })
        val token = currentOutcome.text("continuation")
        if (state in listOf("confirmation", "partial", "input_required") && token.isNotEmpty()) {
            PageButton(session.crmField("confirm"), writable && !changed && actions.busy == null) { submit(token) }
        }
    } else {
        val validOptions = type != "select" || (options.isNotEmpty() &&
            options.all { it.value.isNotEmpty() && it.label.isNotBlank() } &&
            options.map { it.value }.distinct().size == options.size)
        val ready = valid && !duplicate && validOptions && description.length <= (if (deep) 500 else 2000) &&
            (type != "reference" || targets.isNotEmpty()) && (type != "json" || field != null || node.valid)
        PageButton(saveTitle, writable && !changed && actions.busy == null && (operation.archive || ready)) {
            if (operation.archive) confirm = true else submit()
        }
    }
    NessieConfirm(confirm, saveTitle, saveTitle, session.copy("Cancel"), onConfirm = { submit() },
        onDismiss = { confirm = false }, message = session.crmField("archiveHelp"))
}
