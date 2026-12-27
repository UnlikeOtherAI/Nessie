package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import org.json.JSONObject
import works.nessie.ui.*

internal fun PageSession.records(key: String) = copy.text("ClientsRecords", key)

internal data class ClientsRecordScope(val kind: String, val provider: String, val team: String, val objectId: String) {
    val identity get() = segment(provider) + "/" + segment(team)
    val base get() = "$CLIENTS_API/crm-records/$kind/$identity" +
        if (objectId.isEmpty()) "" else "/objects/" + segment(objectId)
    fun recordPath(id: String) = base + "/records/" + segment(id)
    fun detail(objectId: String, id: String) = "/comms/records/$identity/" + segment(objectId) + "/" + segment(id)
    fun accepts(schema: JSONObject) = schema.text("provider") == provider && schema.text("teamId") == team &&
        segment(schema.text("objectId")).isNotEmpty() && (objectId.isEmpty() || schema.text("objectId") == objectId)
}

private data class RecordCatalogue(val authority: JSONObject?, val catalog: JSONObject, val canConfigure: Boolean)

private val recordSetupErrors = setOf("CRM_MODEL_UNCONFIGURED", "CRM_MAPPING_INVALID", "CRM_MODEL_CONFLICT")

/** A directory can return HTTP 200 with a failed CRM scope and no rows. */
internal fun recordDirectoryMessages(
    statuses: List<String>, canConfigure: Boolean, hasRecords: Boolean, query: String, state: String, emptyKey: String,
): List<String> {
    val errors = statuses.filter { it != "ready" }.distinct().map { code ->
        if (!canConfigure && code in recordSetupErrors) "fields.memberErrors.$code" else "fields.errors.$code"
    }
    if (errors.isNotEmpty() || hasRecords) return errors
    if (query.isNotBlank()) return listOf("profiles.noMatch")
    return listOf(if (state == "deleted") "recordLifecycle.empty" else emptyKey)
}

@Composable
internal fun RecordsPage(session: PageSession) {
    val parts = session.uri.pathSegments
    val family = parts.getOrNull(1).orEmpty()
    val fixed = parts.size >= 4
    val actions = rememberActions()
    val title = session.records(when (family) {
        "businesses" -> "businesses.title"
        "locations" -> "profiles.roles.location"
        "customers", "profile-model" -> "profiles.roles.person"
        else -> "profiles.objects"
    })
    ClientsScreen(session, title, actions) {
        if (!session.clientsTeamMatches() || (fixed && family != "customers" && parts[3] != session.route.team)) {
            PageNote(session.records("detail.unavailable"))
        } else if (family == "profile-model") {
            PageRedirect(session, "/comms/customers")
        } else {
            val read = readPage(session.route.owner to session.route.address, actions.version) {
                coroutineScope {
                    val authoritiesJob = async { session.get("$CLIENTS_API/crm-authorities") }
                    val specProvider = if (fixed) segment(parts[2]) else ""
                    val specCatalogJob: Deferred<JSONObject?>? = if (specProvider.isNotEmpty()) async {
                        try {
                            session.get("$CLIENTS_API/crm-profiles/$specProvider/${segment(session.route.team)}/catalog")
                        } catch (cancelled: CancellationException) {
                            throw cancelled
                        } catch (_: Exception) {
                            null
                        }
                    } else null
                    val authorities = authoritiesJob.await()
                    val authority = authorities.rows("authorities").firstOrNull {
                        it.text("teamId") == session.route.team && (!fixed || (it.text("provider") == parts[2] &&
                            (parts[3] == session.route.team || (family == "customers" &&
                                parts[3] == it.text("externalTeamId")))))
                    }
                    val catalog = if (authority == null) JSONObject() else {
                        val expectedProvider = authority.text("provider")
                        val speculative = if (expectedProvider == parts.getOrNull(2)) specCatalogJob?.await() else null
                        if (speculative != null && speculative.text("provider") == expectedProvider &&
                            speculative.text("teamId") == session.route.team) {
                            speculative
                        } else {
                            val identity = segment(expectedProvider) + "/" + segment(session.route.team)
                            session.get("$CLIENTS_API/crm-profiles/$identity/catalog").also {
                                require(it.text("provider") == expectedProvider && it.text("teamId") == session.route.team)
                            }
                        }
                    }
                    RecordCatalogue(authority, catalog,
                        authorities.rows("teams").any { it.id == session.route.team && it.optBoolean("canConfigure") })
                }
            }
            ClientsRead(session, read, actions, session.records("detail.unavailable")) { data ->
                val provider = data.authority?.text("provider").orEmpty()
                if (segment(provider).isEmpty()) {
                    PageNote(session.records("create.noCrm"))
                    if (data.canConfigure) ClientsLink(session.records("create.configure")) {
                        session.open("/admin/apps/deep-crm")
                    } else PageNote(session.records("create.askAdmin"))
                } else {
                    val objects = data.catalog.obj("mapping").obj("objects")
                    val kind = when (family) { "businesses" -> "businesses"; "customers" -> "contacts"; else -> "objects" }
                    val objectId = when (family) {
                        "objects", "records" -> parts.getOrNull(4).orEmpty()
                        "businesses" -> if (fixed) objects.text("business") else ""
                        "customers" -> objects.text("person")
                        else -> ""
                    }
                    val scope = ClientsRecordScope(kind, provider, session.route.team, objectId)
                    val id = when {
                        family == "records" -> parts.getOrNull(5)
                        family == "customers" || (family == "businesses" && fixed) -> parts.getOrNull(4)
                        else -> null
                    }
                    if ((id != null && segment(id).isEmpty()) || (objectId.isNotEmpty() && segment(objectId).isEmpty())) {
                        PageNote(session.records("detail.unavailable"))
                    } else if (id != null) {
                        RecordDetails(session, actions, scope, id, data.catalog)
                    } else if (family == "objects" && objectId.isEmpty()) {
                        data.catalog.rows("objects").forEach { item ->
                            ClientsLink(item.clientsLabel()) {
                                session.open("/comms/objects/" + scope.identity + "/" + segment(item.id))
                            }
                        }
                    } else RecordDirectory(session, actions, scope, family == "locations",
                        objects.text("location"), data.canConfigure)
                }
            }
        }
    }
}

@Composable
private fun RecordDirectory(
    session: PageSession, actions: PageActions, scope: ClientsRecordScope, location: Boolean, locationObject: String,
    canConfigure: Boolean,
) {
    val query = session.clientsParam("q")
    var draft by remember(query) { mutableStateOf(query) }
    val state = if (session.clientsParam("state") == "deleted") "deleted" else "active"
    val limit = session.clientsParam("limit").takeIf { it in listOf("10", "25", "50", "100") } ?: "25"
    val cursor = session.clientsParam("cursor")
    var trail by remember(query, state, limit) { mutableStateOf(listOf<String>()) }
    var creating by remember { mutableStateOf(false) }
    val path = clientsQuery("$CLIENTS_API/crm-records/" + scope.kind, "teamId" to scope.team,
        "objectId" to scope.objectId, "role" to if (location) "location" else "", "query" to query,
        "recordState" to state, "limit" to limit, "cursor" to cursor)
    val read = readPage(session.route.owner to path, actions.version) {
        val data = session.get(path)
        // Business and location rows carry facts beside the name, and naming a choice needs the schema.
        val schemas = if (scope.kind != "businesses" && !location) emptyMap() else coroutineScope {
            data.rows("records")
                .filter { it.text("teamId") == scope.team && it.text("provider") == scope.provider }
                .map { it.text("objectId") }.filter { segment(it).isNotEmpty() }.distinct()
                .map { id ->
                    async {
                        val schema = try { session.get(scope.copy(objectId = id).base + "/schema") }
                        catch (cancelled: CancellationException) { throw cancelled }
                        catch (_: Exception) { JSONObject() }
                        id to schema
                    }
                }.awaitAll().toMap()
        }
        data to schemas
    }
    ClientsField(session.records("profiles.searchRecords"), draft) { draft = it }
    PageButton(session.records("profiles.searchRecords"), draft.trim() != query) {
        session.clientsUpdate("q" to draft.trim(), "cursor" to "", "trail" to "")
    }
    ClientsPicker(session.records("recordLifecycle.show"), state,
        listOf("active", "deleted").map { it to session.records("recordLifecycle.$it") }) {
        session.clientsUpdate("state" to it, "cursor" to "", "trail" to "")
    }
    ClientsPicker(session.records("pageSize"), limit, listOf("10", "25", "50", "100").map { it to it }) {
        session.clientsUpdate("limit" to it, "cursor" to "", "trail" to "")
    }
    val create = if (location) scope.copy(objectId = locationObject) else scope
    val add = session.records(when {
        location -> "profiles.addLocation"
        scope.kind == "businesses" -> "businesses.add"
        else -> "profiles.createRecord"
    })
    if (state == "active" && (create.objectId.isNotEmpty() || scope.kind == "businesses")) {
        PageButton(add) { creating = true }
    }
    if (!location) ClientsLink(session.records("fields.title")) {
        session.open(clientsQuery("/comms/fields/" + scope.kind, "object" to scope.objectId))
    }
    ClientsRead(session, read, actions, session.records("fields.loadFailed")) { (data, schemas) ->
        val records = data.rows("records").filter {
            it.text("teamId") == scope.team && it.text("provider") == scope.provider &&
                segment(it.id).isNotEmpty() && segment(it.text("objectId")).isNotEmpty()
        }
        val emptyKey = when {
            location -> "profiles.noLocations"
            scope.kind == "businesses" -> "businesses.noneYet"
            else -> "profiles.noRecords"
        }
        recordDirectoryMessages(data.rows("scopes").map { it.text("status") }, canConfigure,
            records.isNotEmpty(), query, state, emptyKey).forEach { key ->
            val message = session.records(key)
            PageNote(if (message.endsWith(key)) session.records("fields.loadFailed") else message)
        }
        records.forEach { row ->
            val schema = schemas[row.text("objectId")] ?: JSONObject()
            NessieListRow(row.clientsLabel(), subtitle = session.recordSummary(row, schema, scope.kind, location)
                .ifEmpty { null }, onClick = { session.open(scope.detail(row.text("objectId"), row.id)) })
        }
        if (cursor.isNotEmpty()) PageButton(session.records("previous")) {
            val previous = trail.lastOrNull().orEmpty()
            trail = trail.dropLast(1)
            session.clientsUpdate("cursor" to previous)
        }
        val next = data.text("nextCursor")
        if (next.isNotEmpty()) PageButton(session.records("next")) {
            trail = trail + cursor
            session.clientsUpdate("cursor" to next)
        }
    }
    NessieSheet(title = add, isPresented = creating, onClose = { if (actions.busy == null) creating = false }) {
        RecordEditor(session, actions, create, null) { id, objectId ->
            creating = false
            session.open(scope.detail(objectId, id))
        }
    }
}

@Composable
private fun RecordDetails(session: PageSession, actions: PageActions, scope: ClientsRecordScope, id: String, catalog: JSONObject) {
    val path = scope.recordPath(id)
    val read = readPage(session.route.owner to path, actions.version) {
        session.get("$path?includeDeleted=true").also {
            require(it.obj("record").id == id && scope.accepts(it.obj("schema")))
        }
    }
    ClientsRead(session, read, actions, session.records("detail.unavailable")) { detail ->
        val record = detail.obj("record")
        val schema = detail.obj("schema")
        val bound = scope.copy(kind = schema.text("kind").ifEmpty { scope.kind }, objectId = schema.text("objectId"))
        val mapping = catalog.obj("mapping").obj("objects")
        val role = if (scope.kind == "contacts") "person" else mapping.keys().asSequence()
            .firstOrNull { mapping.text(it) == bound.objectId } ?: when (schema.text("objectType")) {
                "company" -> "business"
                "person" -> "person"
                else -> ""
            }
        val deleted = record.text("state") == "deleted" || !record.isNull("deletedAt")
        val redacted = record.optJSONArray("redactedKeys")
        val hidden = (0 until (redacted?.length() ?: 0)).map { redacted?.optString(it) }.toSet()
        var editor by remember(id) { mutableStateOf(false) }
        PageNote(record.clientsLabel())
        if (deleted) PageNote(session.records("recordLifecycle.deleted"))
        val contacts = readRecordContacts(session, actions, bound, id,
            role.takeIf { !deleted && it in listOf("person", "business", "location") }.orEmpty())
        var reviewing by remember(id) { mutableStateOf(0) }
        val person = contacts.value
        if (!deleted && role == "person" && person != null) RecordPersonIntro(
            session, record.clientsLabel(), person,
        ) { other ->
            reviewing += 1
            session.clientsUpdate("review" to "with:$other")
        }
        val fields = schema.rows("fields")
        NessieSection(title = session.records("fields.title")) {
            fields.forEach { field ->
                val value = record.obj("values").opt(field.text("key"))
                val display = if (field.text("key") in hidden) session.records("fields.restricted")
                    else session.recordReadable(value, field)
                if (display.isNotEmpty()) {
                    NessieListRow(session.fieldLabel(field), subtitle = display, subtitleLines = Int.MAX_VALUE)
                }
            }
        }
        if (!deleted) {
            PageButton(session.records("editRecord")) { editor = true }
        }
        RecordLifecycleActions(session, actions, bound, record, schema, deleted)
        if (!deleted) {
            RecordTickets(session, actions, bound, id)
            val customer = PlanCustomer(bound.provider, bound.team, bound.objectId, id)
            PlannedEvents(session, "record", customer.key, actions.version, own = true) { form, _ ->
                form.copy(customer = customer)
            }
            RecordJournal(session, actions, bound, schema, id, role)
            RecordAssignedContacts(session, actions, contacts, role, reviewing)
            if (role == "person" && scope.kind == "contacts") RecordMarketing(session, actions, id)
            RecordStageSettings(session, actions, bound, schema)
            RecordAffiliations(session, actions, bound, record, schema, catalog, role)
            RecordRelations(session, actions, bound, record, schema, catalog, role)
            if (scope.provider == "deepcrm") RecordWatch(session, actions, bound, schema, id)
            RecordFinance(session, actions, bound, schema, id, role)
        }
        NessieSheet(title = session.records("editRecord"), isPresented = editor,
            onClose = { if (actions.busy == null) editor = false }) {
            RecordEditor(session, actions, bound, record) { _, _ -> editor = false; actions.refresh() }
        }
    }
}
