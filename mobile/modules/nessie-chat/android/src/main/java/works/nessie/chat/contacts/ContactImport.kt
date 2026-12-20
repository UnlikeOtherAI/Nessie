package works.nessie.chat

import android.content.ContentResolver
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import works.nessie.ui.*

private const val IMPORT_ROOT = "$CLIENTS_API/customer-imports"

@Composable
internal fun ContactImport(session: PageSession, actions: PageActions) {
    val version = session.clientsParam("importId")
    val read = readPage(session.route.owner to version, actions.version) {
        val authorities = session.get("$CLIENTS_API/crm-authorities")
        val authority = authorities.rows("authorities").firstOrNull { it.text("teamId") == session.route.team }
        val allowed = authorities.rows("teams").any { it.id == session.route.team && it.optBoolean("canConfigure") }
        Triple(authority, allowed, if (authority == null) emptyList() else
            session.get("$CLIENTS_API/contact-lists").rows("lists"))
    }
    ClientsRead(session, read, actions, session.contacts("contacts.loadFailed")) { (authority, canConfigure, lists) ->
        if (authority == null) {
            PageNote(session.records("create.noCrm"))
            if (canConfigure) ClientsLink(session.records("create.configure")) { session.open("/admin/apps/deep-crm") }
        } else if (version.isEmpty()) {
            ContactImportSources(session, actions, authority)
        } else if (segment(version).isNotEmpty()) {
            ContactImportBatch(session, actions, version, lists, authority)
        }
    }
}

@Composable
internal fun ContactCreateRecord(
    session: PageSession, actions: PageActions, authority: JSONObject, contact: JSONObject?,
    listId: String, close: () -> Unit,
) {
    val scope = ClientsRecordScope("contacts", authority.text("provider"), session.route.team, "")
    if (authority.text("teamId") != scope.team || segment(scope.provider).isEmpty()) return
    var destination by remember(listId) { mutableStateOf(listId) }
    val lists = readPage(session.route.owner to "contact-editor-lists", actions.version) {
        if (contact == null) session.get("$CLIENTS_API/contact-lists").rows("lists") else emptyList()
    }
    if (contact == null) ClientsRead(session, lists, actions, session.contacts("contacts.loadFailed")) {
        ClientsPicker(session.contacts("lists.title"), destination,
            listOf("" to session.contacts("contacts.title")) + it.map { row -> row.id to row.clientsLabel() }) {
            destination = it
        }
    }
    var created by remember { mutableStateOf<Pair<String, String>?>(null) }
    suspend fun finish(id: String, objectId: String) {
        if (contact != null) {
            for (index in 0 until 50) {
                val response = session.get(contactApi(contact.id))
                if (response.text("status") == "merged") break
                val current = response.obj("contact")
                require(current.text("teamId") == scope.team)
                val item = current.rows("identities").firstOrNull { it.isNull("assignment") } ?: break
                session.clientsWrite(contactApi(current.id) + "/identities/" + segment(item.id) + "/assignment", "PUT",
                    clientsBody("requestId" to UUID.randomUUID().toString(), "expectedRevision" to current.optInt("revision"),
                        "expectedTarget" to JSONObject.NULL, "target" to clientsBody("kind" to "person",
                            "provider" to scope.provider, "objectId" to objectId, "recordId" to id)))
            }
        }
        if (destination.isNotEmpty()) {
            require(lists.value.orEmpty().any { it.id == destination })
            session.post("$CLIENTS_API/contact-lists/" + segment(destination) + "/members",
                clientsBody("recordIds" to JSONArray(listOf(id))))
        }
        close()
        session.open("/comms/customers/" + scope.identity + "/" + segment(id))
    }
    val pending = created
    if (pending == null) RecordEditor(session, actions, scope, null, contact?.clientsLabel().orEmpty()) { id, objectId ->
        created = id to objectId
        finish(id, objectId)
    }
    else PageButton(session.contacts("contacts.retry"), actions.busy == null) {
        actions.submit("finish-person", session.contacts("contacts.unavailable")) { finish(pending.first, pending.second) }
    }
}

@Composable
private fun ContactImportSources(session: PageSession, actions: PageActions, authority: JSONObject) {
    var byHand by remember { mutableStateOf(false) }
    var source by remember { mutableStateOf("file") }
    var paste by remember { mutableStateOf("") }
    var search by remember { mutableStateOf("") }
    var query by remember { mutableStateOf("") }
    var cursor by remember(query) { mutableStateOf("") }
    var connection by remember(source) { mutableStateOf("") }
    var authorized by remember(source) { mutableStateOf(false) }
    var external by remember(source) { mutableStateOf("") }
    val handler = LocalUriHandler.current
    val resolver = LocalContext.current.contentResolver
    val options = readPage(session.route.owner to "import-sources", actions.version) {
        session.get("$CLIENTS_API/import-sources")
    }
    suspend fun start(input: JSONObject) {
        val created = session.post(IMPORT_ROOT,
            clientsBody("source" to input, "teamId" to session.route.team, "destinationConfirmed" to true))
        require(segment(created.id).isNotEmpty())
        session.open(clientsQuery("/compose/clients-contacts", "importId" to created.id,
            "list" to session.clientsParam("list")))
    }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) actions.submit("import-file", session.contacts("import.errors.limits")) {
            start(readContactImportFile(resolver, uri))
        }
    }
    PageButton(session.contacts("add.ways.hand"), actions.busy == null) { byHand = true }
    NessieSheet(title = session.contacts("unlinked.create"), isPresented = byHand,
        onClose = { if (actions.busy == null) byHand = false }) {
        ContactCreateRecord(session, actions, authority, null, session.clientsParam("list")) { byHand = false }
    }
    ClientsRead(session, options, actions, session.contacts("contacts.loadFailed")) { available ->
        ClientsPicker(session.contacts("add.sources.label"), source,
            listOf("file", "text", "hubspot", "mailchimp", "linkedin").filter {
                it == "file" || available.obj(it).optBoolean("available") || available.obj(it).text("state") == "ready"
            }.map { it to session.contacts(if (it == "text") "add.paste.label" else "add.sources.$it") }) { source = it }
        when (source) {
            "file" -> {
                PageButton(session.contacts("add.file.title"), actions.busy == null) {
                    picker.launch(arrayOf("text/csv", "application/zip", "application/vnd.ms-excel",
                        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                        "application/vnd.oasis.opendocument.spreadsheet"))
                }
                val docs = readPage(Triple(session.route.owner, query, cursor), actions.version) {
                    session.get(clientsQuery("$IMPORT_ROOT/sources", "query" to query, "cursor" to cursor))
                }
                NessieSection(title = session.contacts("import.document")) {
                    ClientsField(session.contacts("import.documentSearch"), search) { search = it }
                    PageButton(session.contacts("contacts.search"), search.trim() != query) { query = search.trim() }
                    ClientsRead(session, docs, actions, session.contacts("contacts.loadFailed")) { data ->
                        data.rows("sources").forEach { doc ->
                            PageButton(doc.clientsLabel(), actions.busy == null) {
                                actions.submit("import-document", session.contacts("contacts.loadFailed")) {
                                    start(clientsBody("kind" to "document", "pageId" to doc.text("pageId"),
                                        "versionId" to doc.text("versionId")))
                                }
                            }
                        }
                        if (cursor.isNotEmpty()) PageButton(session.records("previous")) { cursor = "" }
                        val next = data.text("nextCursor")
                        if (next.isNotEmpty()) PageButton(session.contacts("import.moreSources")) { cursor = next }
                    }
                }
            }
            "text" -> {
                NessiePageMargin {
                    NessieTextArea(paste, { paste = it }, session.contacts("add.paste.placeholder"))
                }
                PageButton(session.contacts("add.paste.find"), paste.isNotBlank() &&
                    paste.length <= 30_000 && actions.busy == null) {
                    actions.submit("import-text", session.contacts("contacts.loadFailed")) {
                        start(clientsBody("kind" to "text", "text" to paste))
                    }
                }
            }
            else -> {
                if (source == "hubspot" || authorized) {
                    val choices = readPage(Triple(session.route.owner, source, connection), actions.version) {
                        when (source) {
                            "hubspot" -> session.get("$CLIENTS_API/import-sources/hubspot/lists").rows("choices")
                            "mailchimp" -> session.get("$CLIENTS_API/import-sources/sessions/" +
                                segment(connection) + "/audiences").rows("choices")
                            else -> emptyList()
                        }
                    }
                    ClientsRead(session, choices, actions, session.contacts("contacts.loadFailed")) { rows ->
                        if (source != "linkedin") ClientsPicker(session.contacts("lists.title"), external,
                            rows.map { it.id to it.clientsLabel() }) { external = it }
                        PageButton(session.contacts("add.paste.find"), actions.busy == null &&
                            (source != "mailchimp" || external.isNotEmpty())) {
                            actions.submit("import-provider", session.contacts("contacts.loadFailed")) {
                                val input = clientsBody("kind" to source)
                                if (source == "hubspot") input.put("listId", external.ifEmpty { null } ?: JSONObject.NULL)
                                else {
                                    input.put("sessionId", connection)
                                    if (source == "mailchimp") input.put("audienceId", external)
                                }
                                start(input)
                            }
                        }
                    }
                } else {
                    PageButton(session.contacts("add.sources.$source"), actions.busy == null) {
                        actions.submit("import-connect", session.contacts("contacts.loadFailed")) {
                            val auth = session.post("$CLIENTS_API/import-sources/$source/connect", JSONObject())
                            val address = Uri.parse(auth.text("authorizeUrl"))
                            require(address.scheme == "https" && !address.host.isNullOrBlank() && address.userInfo == null)
                            connection = auth.text("sessionId")
                            require(segment(connection).isNotEmpty())
                            handler.openUri(address.toString())
                        }
                    }
                    if (connection.isNotEmpty()) {
                        PageNote(session.contacts("add.signIn.waiting", "service" to session.contacts("add.sources.$source")))
                        LaunchedEffect(connection) {
                            repeat(60) {
                                delay(2_000)
                                val data = try {
                                    session.get("$CLIENTS_API/import-sources/sessions/" + segment(connection))
                                } catch (_: PageFailure) { return@LaunchedEffect }
                                if (data.text("status") == "authorized") {
                                    authorized = true
                                    return@LaunchedEffect
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

private suspend fun readContactImportFile(resolver: ContentResolver, uri: Uri): JSONObject = withContext(Dispatchers.IO) {
    val name = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
        if (it.moveToFirst()) it.getString(0) else null
    } ?: error("Missing file name")
    val bytes = resolver.openInputStream(uri)?.use { input ->
        val output = java.io.ByteArrayOutputStream()
        val buffer = ByteArray(8192)
        while (true) {
            val read = input.read(buffer)
            if (read == -1) break
            require(output.size() + read <= 8 * 1024 * 1024)
            output.write(buffer, 0, read)
        }
        output.toByteArray()
    } ?: error("Unable to read file")
    clientsBody("kind" to "upload", "filename" to name, "contentBase64" to Base64.encodeToString(bytes, Base64.NO_WRAP))
}
