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
        fun locked(field: JSONObject) =
            field.optBoolean("readOnly") || (record != null && field.optBoolean("immutableOnUpdate"))
        val shown = recordShownFields(schema, { record?.obj("values")?.isNull(it.text("key")) == false }, record != null)
        val fields = shown.filter { it.text("key") !in hidden && !it.optBoolean("readOnly") }
        val layout = recordLayout(schema, shown) {
            val name = it.text("key")
            record?.obj("values")?.isNull(name) == false || initialValues.has(name)
        }
        var problems by remember(store) { mutableStateOf(mapOf<String, String>()) }
        var showMore by remember(store) { mutableStateOf(false) }
        var reconnect by remember(store) { mutableStateOf(false) }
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
        if (persistenceError) PageNote(session.records("create.keepOpen"))
        if (attempt != null && actions.busy == null) PageNote(session.records("create.recovery"))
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
            var failure = ""
            reconnect = false
            if (attempt == null && continueToken.isEmpty()) {
                problems = fields.filter { field ->
                    !locked(field) && (record == null || changes.containsKey(field.text("key"))) &&
                        !recordValid(field, fieldValue(field))
                }.associate { field ->
                    val empty = fieldValue(field).let { it == null || it == JSONObject.NULL }
                    field.text("key") to session.records(if (empty) "fields.requiredValue" else "fields.invalidValue")
                }
                if (problems.isNotEmpty()) {
                    if (layout.primary.none { it.text("key") in problems }) showMore = true
                    return
                }
            }
            actions.submitRecovering("record", { error ->
                reconnect = (error as? PageFailure)?.detail?.text("code") == "CRM_UNAUTHORIZED"
                failure.ifEmpty { session.recordsFailure(error) }
            }) {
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
                    failure = afterSaveFailure.orEmpty()
                    onSaved(id, objectId)
                }
            }
        }
        @Composable fun row(field: JSONObject) {
            val name = field.text("key")
            val frozen = attempt != null || actions.busy == "record"
            RecordFormField(session, actions, scope, field, fieldValue(field)?.takeUnless { it == JSONObject.NULL },
                locked = frozen || locked(field), restricted = name in hidden, error = problems[name]) {
                changes[name] = it ?: JSONObject.NULL
                problems = problems - name
            }
        }
        if (result == null) {
            if (reconnect) ClientsLink(session.records("fields.reconnect")) { session.open("/admin/apps/deep-crm") }
            if (problems.isNotEmpty()) PageNote(session.records("profiles.invalidValues"))
            layout.primary.forEach { row(it) }
            if (layout.more.isNotEmpty()) {
                NessieDisclosure(session.records("profiles.moreFields"), showMore, { showMore = it }) {
                    layout.more.forEach { group ->
                        if (group.label.isNotEmpty()) PageNote(group.label)
                        group.fields.forEach { row(it) }
                    }
                }
            }
            PageButton(session.records("fields.save"), canSave && actions.busy == null) { submit() }
            if (record == null && (attempt != null || changes.isNotEmpty())) {
                PageButton(session.records("create.discardDraft"), actions.busy == null) {
                    actions.submit("discard", session.records("create.keepOpen")) {
                        store.clear()
                        attempt = null
                        changes.clear()
                        problems = emptyMap()
                    }
                }
            }
        } else {
            RecordOutcome(session, actions, result!!) { submit(it) }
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





/** A reference picker reads one team. Only a ready scope can confirm no matches. */
internal fun recordPickerReady(statuses: List<String>) = statuses.isNotEmpty() && statuses.all { it == "ready" }

@Composable
internal fun RecordReferenceField(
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
        val failure = session.records("assignment.searchFailed")
        ClientsRead(session, read, actions, failure) { (objects, page) ->
            if (read.failed) return@ClientsRead
            if (objects.size > 1) ClientsPicker(session.records("profiles.object"), chosen,
                objects.map { it.id to it.clientsLabel() }) { chosen = it }
            if (read.loading) {
                NessieSpinner(label = session.copy("Loading…"))
                return@ClientsRead
            }
            if (!recordPickerReady(page.rows("scopes").map { it.text("status") })) {
                NessieErrorState(failure, layout = NessieStateLayout.Inline, onRetry = actions::refresh)
                return@ClientsRead
            }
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
