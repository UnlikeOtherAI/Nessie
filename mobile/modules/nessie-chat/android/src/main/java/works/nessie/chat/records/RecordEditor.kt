package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID
import works.nessie.ui.*

internal fun recordFieldDisplay(value: Any?, field: JSONObject = JSONObject()): String = when (value) {
    null, JSONObject.NULL -> ""
    is JSONArray -> (0 until value.length()).map { recordFieldDisplay(value.opt(it), field) }
        .filter { it.isNotEmpty() }.joinToString(", ")
    is JSONObject -> when (field.text("type")) {
        "personal_name" -> listOf("first", "middle", "last").map(value::text).filter { it.isNotEmpty() }.joinToString(" ")
        "reference" -> value.clientsLabel().ifEmpty { value.text("recordId") }
        else -> value.toString()
    }
    else -> field.rows("options").firstOrNull { it.opt("value") == value }?.clientsLabel() ?: value.toString()
}

@Composable
internal fun RecordEditor(
    session: PageSession,
    actions: PageActions,
    scope: ClientsRecordScope,
    record: JSONObject?,
    initialName: String = "",
    initialValues: JSONObject = JSONObject(),
    draftContext: String = "",
    afterSaveFailure: String? = null,
    expectedAuthority: JSONObject? = null,
    onSaved: suspend (String, String) -> Unit,
) {
    val read = readPage(session.route.owner to scope.base, actions.version) {
        session.get(scope.base + "/schema").also {
            require(scope.accepts(it))
            if (expectedAuthority != null) {
                require(it.text("authorityId") == expectedAuthority.obj("binding").text("authorityId") &&
                    it.text("authorityVersion") == expectedAuthority.obj("provenance").text("authorityVersion"))
            }
        }
    }
    ClientsRead(session, read, actions, session.records("fields.loadFailed")) { schema ->
        val objectId = schema.text("objectId")
        val base = scope.copy(kind = schema.text("kind").ifEmpty { scope.kind }, objectId = objectId).base
        var result by remember(base, record?.id) { mutableStateOf<JSONObject?>(null) }
        val context = JSONArray(listOf("crm", schema.text("provider"), schema.text("authorityId"),
            schema.text("authorityBinding"), objectId, draftContext.ifEmpty { session.route.address }, record?.id.orEmpty())).toString()
        val store = rememberClientDraftStore(session, context)
        val saved = readPage(store, 0) { if (record == null) store.read() else JSONObject() }
        if (saved.failed) NessieErrorState(session.records("create.keepOpen"))
        val recovery = saved.value ?: return@ClientsRead
        var attempt by remember(store) { mutableStateOf(recovery.optJSONObject("attempt")) }
        var persistenceError by remember(store) { mutableStateOf(false) }
        val redacted = record?.optJSONArray("redactedKeys")
        val hidden = (0 until (redacted?.length() ?: 0)).map { redacted?.optString(it) }.toSet()
        val fields = schema.rows("fields").filter {
            it.text("key") !in hidden && !it.optBoolean("readOnly") && it.text("type") != "unsupported"
        }
        val changes = remember(store) {
            val values = attempt?.obj("values") ?: recovery.obj("values")
            mutableStateMapOf<String, Any?>().apply {
                fields.forEach { field ->
                    val name = field.text("key")
                    if (values.has(name)) put(name, values.opt(name))
                }
            }
        }
        val snapshot = changes.toMap()
        LaunchedEffect(store, snapshot, attempt) {
            if (record == null && attempt == null && snapshot.isNotEmpty()) {
                try {
                    store.save(JSONObject().put("values", JSONObject(snapshot)))
                    persistenceError = false
                } catch (cancelled: CancellationException) { throw cancelled }
                catch (_: Exception) { persistenceError = true }
            }
        }
        if (persistenceError || attempt != null) PageNote(session.records("create.keepOpen"))
        val canSave = if (record == null) schema.optBoolean("canCreate", true) else record.opt("version") != null
        fun fieldValue(field: JSONObject): Any? {
            val key = field.text("key")
            if (changes.containsKey(key)) return changes[key]
            record?.obj("values")?.opt(key)?.let { return it }
            initialValues.opt(key)?.let { return it }
            if (initialName.isEmpty() || key != schema.text("nameField")) return null
            return if (field.text("type") == "personal_name") clientsBody("first" to initialName) else initialName
        }
        fun submit(continueToken: String = "") {
            val invalid = session.records("fields.invalidValue")
            var failure = invalid
            actions.submitRecovering("record", { failure }) {
                val values = JSONObject()
                fields.forEach { field ->
                    val key = field.text("key")
                    val value = fieldValue(field)
                    if ((record == null && value != null) || changes.containsKey(key)) {
                        values.put(key, value ?: JSONObject.NULL)
                    }
                }
                val body = clientsBody("authorityVersion" to schema.text("authorityVersion"),
                    "schemaVersion" to schema.text("schemaVersion"), "values" to values)
                val response = try {
                    when {
                        continueToken.isNotEmpty() -> session.post("$base/continue",
                            clientsBody("continuation" to continueToken, "confirmed" to true))
                        record == null -> {
                            val original = attempt ?: body.put("idempotencyKey", UUID.randomUUID().toString())
                            check(original.obj("values").keys().asSequence().none { it in hidden })
                            attempt = original
                            store.save(JSONObject().put("attempt", original))
                            session.post("$base/records", original)
                        }
                        else -> session.clientsWrite("$base/records/" + segment(record.id), "PATCH",
                            body.put("version", record.opt("version")))
                    }
                } catch (failure: PageFailure) {
                    if (failure.details?.text("createAttemptState") == "not_applied") {
                        store.save(JSONObject().put("values", values))
                        attempt = null
                    }
                    throw failure
                }
                result = response
                if (response.text("state") == "done") {
                    val id = record?.id ?: response.text("recordId")
                    require(segment(id).isNotEmpty())
                    if (record == null) store.clear()
                    failure = afterSaveFailure ?: invalid
                    onSaved(id, objectId)
                }
            }
        }
        if (result == null) {
            fields.forEach { field ->
                if (attempt == null && actions.busy != "record") {
                    RecordField(session, actions, scope, field, fieldValue(field)) { changes[field.text("key")] = it ?: JSONObject.NULL }
                } else NessieListRow(field.clientsLabel(), subtitle = recordFieldDisplay(fieldValue(field), field))
            }
            PageButton(session.records("fields.save"), canSave && actions.busy == null) { submit() }
        } else {
            RecordOutcome(session, actions, result!!) { submit(it) }
        }
    }
}

@Composable
private fun RecordField(
    session: PageSession, actions: PageActions, scope: ClientsRecordScope,
    field: JSONObject, value: Any?, change: (Any?) -> Unit,
) {
    val label = field.clientsLabel()
    val type = field.text("type")
    val multiple = field.optBoolean("multiple")
    when {
        multiple && type != "reference" -> {
            val items = value as? JSONArray ?: JSONArray()
            val itemField = JSONObject(field.toString()).put("multiple", false)
            for (index in 0 until items.length()) {
                key(index) {
                    RecordField(session, actions, scope, itemField, items.opt(index)) {
                        change(JSONArray(items.toString()).put(index, it ?: JSONObject.NULL))
                    }
                    PageButton(session.records("fields.remove")) { change(JSONArray(items.toString()).apply { remove(index) }) }
                }
            }
            PageButton(session.records("fields.addAnother")) { change(JSONArray(items.toString()).put(JSONObject.NULL)) }
        }
        type == "reference" -> RecordReferenceField(session, actions, scope, field, value, change)
        type in listOf("date", "datetime") && !multiple -> RecordDate(session, label, type == "date", value, change)
        type == "hours" && !multiple -> RecordHours(session, label, value as? JSONObject, change)
        type == "json" && !multiple -> RecordJson(session, label, field.obj("config").obj("schema"), value, change)
        type == "boolean" && !multiple -> NessieSwitchRow(label, value == true, { change(it) })
        type == "select" && !multiple -> {
            val options = field.rows("options")
            ClientsPicker(label, value?.toString(), options.map { it.optString("value") to it.clientsLabel() }) { key ->
                change(options.firstOrNull { it.optString("value") == key }?.opt("value"))
            }
        }
        type in listOf("personal_name", "currency", "location") && !multiple -> {
            val name = value as? JSONObject ?: JSONObject()
            val members = when (type) {
                "personal_name" -> listOf("first", "last") + if (name.has("full")) listOf("full") else emptyList()
                "currency" -> listOf("amount", "currency")
                else -> listOf("line1", "line2", "city", "postal", "region", "country") +
                    if (name.has("lat") || name.has("lng")) listOf("lat", "lng") else emptyList()
            }
            members.forEach { part ->
                ClientsField(session.records("profiles.members.$part"), recordFieldDisplay(name.opt(part))) { input ->
                    val updated = JSONObject(name.toString())
                    if (input.isBlank()) updated.remove(part)
                    else updated.put(part, if (part in listOf("lat", "lng")) input.toDoubleOrNull() ?: input else input)
                    change(updated.takeIf { it.length() > 0 })
                }
            }
        }
        else -> {
            var draft by remember(value) { mutableStateOf(recordFieldDisplay(value)) }
            ClientsField(label, draft) { text ->
                draft = text
                change(when {
                    text.isBlank() -> JSONObject.NULL
                    type == "number" -> text.toDoubleOrNull()?.takeIf(Double::isFinite) ?: text
                    else -> text
                })
            }
        }
    }
}

@Composable
internal fun RecordDate(session: PageSession, label: String, dateOnly: Boolean, value: Any?, change: (Any?) -> Unit) {
    val formatter = SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).apply { isLenient = false }
    val selected = (value as? String)?.let {
        if (dateOnly) runCatching { formatter.parse(it) }.getOrNull() else parseTime(it)
    }
    fun set(date: Date) = change(if (dateOnly) formatter.format(date) else wireTime(date))
    if (selected == null) PageButton(label) { set(Date()) }
    else {
        LocalDateTimeRow(session.copy, label, selected, ::set, mode = if (dateOnly) NessieDateMode.Date else NessieDateMode.DateTime)
        PageButton(session.records("profiles.clear")) { change(null) }
    }
}

@Composable
internal fun RecordOutcome(
    session: PageSession, actions: PageActions, result: JSONObject, onConfirm: (String) -> Unit,
) {
    val state = result.text("state")
    if (state == "done") return
    val token = result.text("continuation")
    val label = when (state) {
        "approval_required" -> "recordLifecycle.approvalPending"
        "input_required" -> "fields.confirm"
        else -> "fields.loadFailed"
    }
    PageNote(result.text("message").ifEmpty { session.records(label) })
    if (state in listOf("input_required", "confirmation", "partial") && token.isNotEmpty()) {
        var confirm by remember(token) { mutableStateOf(false) }
        PageButton(session.records("fields.confirm"), actions.busy == null) { confirm = true }
        NessieConfirm(confirm, session.records("fields.confirm"), session.records("fields.confirm"),
            session.copy("Cancel"), onConfirm = { onConfirm(token) }, onDismiss = { confirm = false },
            message = result.text("message").ifEmpty { null }, destructive = false)
    }
}

@Composable
internal fun RecordLifecycleActions(
    session: PageSession, actions: PageActions, scope: ClientsRecordScope,
    record: JSONObject, schema: JSONObject, deleted: Boolean,
) {
    val capabilities = schema.obj("capabilities")
    val lifecycle = capabilities.obj("recordLifecycle")
    val operation = if (deleted) "restore" else "delete"
    val ifAllowed = schema.optBoolean(if (deleted) "canRestore" else "canDelete") ||
        lifecycle.obj(operation).text("state") == "ready" ||
        capabilities.obj(if (deleted) "recordRestore" else "recordDelete").text("state") == "ready"
    if ((!ifAllowed && scope.provider != "deepcrm") || schema.text("authorityBinding").isEmpty() || record.isNull("version")) return
    var confirm by remember(record.id, operation) { mutableStateOf(false) }
    var result by remember(record.id, operation) { mutableStateOf<JSONObject?>(null) }
    var uncertain by remember(record.id, operation) { mutableStateOf(false) }
    val title = session.records("recordLifecycle.$operation")
    val path = scope.base + "/records/" + segment(record.id)
    val help = if (deleted) "recordLifecycle.restoreHelp" else "recordLifecycle.deleteHelp"
    fun submit(token: String = "") {
        actions.submit(operation, session.records("recordLifecycle.readFailed")) {
            uncertain = true
            val response = if (token.isEmpty()) {
                session.post("$path/$operation", clientsBody("version" to record.opt("version"),
                    "authorityVersion" to schema.text("authorityVersion"), "schemaVersion" to schema.text("schemaVersion"),
                    "confirmed" to true))
            } else session.post(scope.base + "/continue", clientsBody("continuation" to token, "confirmed" to true))
            uncertain = false
            result = response
            if (response.text("state") == "done") actions.refresh()
        }
    }
    if (result == null && !uncertain) PageButton(title, actions.busy == null) { confirm = true }
    NessieConfirm(confirm, title, title, session.copy("Cancel"), onConfirm = { submit() },
        onDismiss = { confirm = false }, message = session.records(help), destructive = !deleted)
    if (uncertain || result?.text("state") == "approval_required") {
        PageNote(session.records(if (uncertain) "recordLifecycle.unknown" else "recordLifecycle.approvalPending"))
        PageButton(session.records("recordLifecycle.check"), actions.busy == null) {
            actions.submit("reconcile", session.records("recordLifecycle.stillUnknown")) {
                val latest = session.get("$path?includeDeleted=true")
                val fresh = latest.obj("record")
                require(fresh.id == record.id && scope.accepts(latest.obj("schema")) &&
                    (!fresh.isNull("deletedAt")) == !deleted)
                uncertain = false
                result = null
                actions.refresh()
            }
        }
    } else result?.let { RecordOutcome(session, actions, it) { token -> submit(token) } }
}





@Composable
private fun RecordReferenceField(
    session: PageSession, actions: PageActions, scope: ClientsRecordScope,
    field: JSONObject, value: Any?, change: (Any?) -> Unit,
) {
    val rawTargets = field.optJSONArray("targetObjectIds")
    val targets = (0 until (rawTargets?.length() ?: 0)).mapNotNull { rawTargets?.optString(it) }
        .filter { segment(it).isNotEmpty() }
    val multiple = field.optBoolean("multiple")
    val values = if (multiple) (value as? JSONArray)?.rows().orEmpty() else listOfNotNull(value as? JSONObject)
    var showing by remember(field.text("key")) { mutableStateOf(false) }
    PageNote(field.clientsLabel())
    values.forEachIndexed { index, reference ->
        val display = recordFieldDisplay(reference, field)
        if (segment(reference.text("objectId")).isNotEmpty() && segment(reference.text("recordId")).isNotEmpty()) {
            ClientsLink(display.ifEmpty { session.records("profiles.linkedRecord") }) {
                session.open(scope.detail(reference.text("objectId"), reference.text("recordId")))
            }
        }
        PageButton(session.records("fields.remove")) {
            change(if (multiple) JSONArray(values.filterIndexed { i, _ -> i != index }) else null)
        }
    }
    PageButton(session.records("profiles.chooseRecord"), targets.isNotEmpty() && actions.busy == null) {
        showing = true
    }
    NessieSheet(title = session.records("profiles.chooseRecord"), isPresented = showing, onClose = { showing = false }) {
        var chosen by remember { mutableStateOf(targets.firstOrNull().orEmpty()) }
        var draft by remember { mutableStateOf("") }
        var query by remember { mutableStateOf("") }
        var cursor by remember(chosen, query) { mutableStateOf("") }
        val profile = "$CLIENTS_API/crm-profiles/" + scope.identity + "/catalog"
        val read = readPage(listOf(session.route.owner, profile, chosen, query, cursor), actions.version) {
            val catalog = session.get(profile)
            require(catalog.text("teamId") == scope.team && catalog.text("provider") == scope.provider)
            val page = session.get(clientsQuery("$CLIENTS_API/crm-records/objects", "teamId" to scope.team,
                "objectId" to chosen, "query" to query, "limit" to "25", "cursor" to cursor))
            catalog.rows("objects").filter { it.id in targets } to page
        }
        ClientsField(session.records("profiles.searchRecords"), draft) { draft = it }
        PageButton(session.records("profiles.searchRecords"), draft.trim() != query) { query = draft.trim() }
        ClientsRead(session, read, actions, session.records("fields.loadFailed")) { (objects, page) ->
            if (objects.size > 1) ClientsPicker(session.records("profiles.object"), chosen,
                objects.map { it.id to it.clientsLabel() }) { chosen = it }
            val rows = page.rows("records").filter {
                it.text("teamId") == scope.team && it.text("provider") == scope.provider &&
                    it.text("objectId") == chosen && segment(it.id).isNotEmpty()
            }
            if (rows.isEmpty()) PageNote(session.records("profiles.noMatch"))
            rows.forEach { row ->
                PageButton(row.clientsLabel(), actions.busy == null) {
                    val reference = clientsBody("objectId" to chosen, "recordId" to row.id,
                        "displayName" to row.clientsLabel())
                    val appended = (values + reference).distinctBy { it.text("objectId") to it.text("recordId") }
                    change(if (multiple) JSONArray(appended) else reference)
                    showing = false
                }
            }
            if (cursor.isNotEmpty()) PageButton(session.records("previous")) { cursor = "" }
            val next = page.text("nextCursor")
            if (next.isNotEmpty()) PageButton(session.records("next")) { cursor = next }
        }
    }
}
