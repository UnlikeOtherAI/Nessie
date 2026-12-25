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
import org.json.JSONObject
import works.nessie.ui.*

private const val IMPORT_ROOT = "$CLIENTS_API/customer-imports"
private const val SOURCES_ROOT = "$CLIENTS_API/import-sources"
private const val LINKEDIN_EXPORT_URL = "https://www.linkedin.com/mypreferences/d/download-my-data"
private const val IMPORT_BYTES = 8 * 1024 * 1024
private val IMPORT_EXTENSIONS = setOf("csv", "tsv", "txt", "xlsx", "xls", "xlsm", "xlsb", "ods")

/** By hand, a file or another service, or pasted text: what the web's Add contacts offers. */
@Composable
internal fun ContactImportSources(session: PageSession, actions: PageActions, authority: JSONObject) {
    var byHand by remember { mutableStateOf(false) }
    var source by remember { mutableStateOf("file") }
    var paste by remember { mutableStateOf("") }
    val options = readPage(session.route.owner to "import-sources", actions.version) { session.get(SOURCES_ROOT) }
    val start: (String, suspend () -> JSONObject) -> Unit = { action, build ->
        actions.submitRecovering(action, session::importFailure) {
            val created = session.post(IMPORT_ROOT, clientsBody("source" to build(), "teamId" to session.route.team,
                "destinationConfirmed" to true))
            require(segment(created.id).isNotEmpty())
            session.open(clientsQuery("/compose/clients-contacts", "importId" to created.id,
                "list" to session.clientsParam("list")))
        }
    }
    PageNote(session.contacts("add.lead"))
    PageButton(session.contacts("add.ways.hand"), actions.busy == null) { byHand = true }
    NessieSheet(title = session.contacts("unlinked.create"), isPresented = byHand,
        onClose = { if (actions.busy == null) byHand = false }) {
        ContactCreateRecord(session, actions, authority, null, session.clientsParam("list")) { byHand = false }
    }
    ClientsRead(session, options, actions, session.contacts("contacts.loadFailed")) { available ->
        // HubSpot is not offered here: agents own transfers through its connector, as on the web.
        val offered = listOfNotNull("file", "linkedin",
            "mailchimp".takeIf { available.obj("mailchimp").optBoolean("available") },
            "text".takeIf { available.obj("text").optBoolean("available") })
        ClientsPicker(session.contacts("add.sources.label"), source, offered.map {
            it to session.contacts(if (it == "text") "add.ways.paste" else "add.sources.$it")
        }) { source = it }
        when (source) {
            "file" -> ImportFileSource(session, actions, start)
            "linkedin" -> ImportLinkedIn(session, actions, available.obj("linkedin").optBoolean("available"), start)
            "mailchimp" -> ImportMailchimp(session, actions, start)
            else -> {
                PageNote(session.contacts("add.paste.text"))
                NessiePageMargin { NessieTextArea(paste, { paste = it }, session.contacts("add.paste.placeholder")) }
                PageButton(session.contacts("add.paste.find"),
                    paste.isNotBlank() && paste.length <= 30_000 && actions.busy == null) {
                    start("import-text") { clientsBody("kind" to "text", "text" to paste) }
                }
                if (paste.length > 30_000) PageNote(session.contacts("import.errors.textTooLong"))
            }
        }
    }
}

private typealias ImportStart = (String, suspend () -> JSONObject) -> Unit

@Composable
private fun ImportFileButton(
    session: PageSession, actions: PageActions, label: String, archives: Boolean, start: ImportStart,
) {
    val resolver = LocalContext.current.contentResolver
    val extensions = if (archives) IMPORT_EXTENSIONS + "zip" else IMPORT_EXTENSIONS
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) start("import-file") { readContactImportFile(resolver, uri, extensions) }
    }
    // Every file is offered: providers name tab and macro workbooks by types Android cannot filter on.
    PageButton(label, actions.busy == null) { picker.launch(arrayOf("*/*")) }
}

@Composable
private fun ImportFileSource(session: PageSession, actions: PageActions, start: ImportStart) {
    var search by remember { mutableStateOf("") }
    var query by remember { mutableStateOf("") }
    var cursor by remember(query) { mutableStateOf("") }
    val rows = java.text.NumberFormat.getIntegerInstance(session.copy.locale).format(10_000)
    PageNote(session.contacts("add.file.text", "rows" to rows))
    ImportFileButton(session, actions, session.contacts("add.file.chooseMobile"), false, start)
    PageNote(session.contacts("add.file.formats"))
    val docs = readPage(Triple(session.route.owner, query, cursor), actions.version) {
        session.get(clientsQuery("$IMPORT_ROOT/sources", "query" to query, "cursor" to cursor))
    }
    NessieSection(title = session.contacts("add.file.fromDocuments")) {
        ClientsField(session.contacts("import.documentSearch"), search) { search = it }
        PageButton(session.contacts("contacts.search"), search.trim() != query) { query = search.trim() }
        ClientsRead(session, docs, actions, session.contacts("import.errors.sources")) { data ->
            if (data.rows("sources").isEmpty()) PageNote(session.contacts("import.noSources"))
            data.rows("sources").forEach { doc ->
                // One exact saved version is read, so each row says when that was.
                val saved = session.copy.date(doc.text("savedAt"))
                NessieListRow(title = doc.clientsLabel(), subtitle = session.contacts("import.saved", "time" to saved),
                    onClick = {
                    start("import-document") {
                        clientsBody("kind" to "document", "pageId" to doc.text("pageId"),
                            "versionId" to doc.text("versionId"))
                    }
                })
            }
            if (cursor.isNotEmpty()) PageButton(session.records("previous")) { cursor = "" }
            val next = data.text("nextCursor")
            if (next.isNotEmpty()) PageButton(session.contacts("import.moreSources")) { cursor = next }
        }
    }
}

@Composable
private fun ImportLinkedIn(
    session: PageSession, actions: PageActions, signInOffered: Boolean, start: ImportStart,
) {
    val handler = LocalUriHandler.current
    if (signInOffered) {
        PageNote(session.contacts("add.linkedin.signInText"))
        ImportSignIn(session, actions, "linkedin", "LinkedIn") { connection, _ ->
            PageNote(session.contacts("add.linkedin.connected"))
            PageButton(session.contacts("add.continue"), actions.busy == null) {
                start("import-provider") { clientsBody("kind" to "linkedin", "sessionId" to connection) }
            }
        }
        PageNote(session.contacts("add.linkedin.elsewhere"))
    } else PageNote(session.contacts("add.linkedin.text"))
    listOf("open", "request", "drop").forEachIndexed { index, step ->
        PageNote("${index + 1}. " + plainWords(session.contacts("add.linkedin.steps.$step")))
    }
    ClientsLink(session.contacts("add.signIn.open", "service" to "LinkedIn")) { handler.openUri(LINKEDIN_EXPORT_URL) }
    PageNote(session.contacts("add.linkedin.emails"))
    ImportFileButton(session, actions, session.contacts("add.file.chooseMobile"), true, start)
    PageNote(session.contacts("add.linkedin.formats"))
}

@Composable
private fun ImportMailchimp(session: PageSession, actions: PageActions, start: ImportStart) {
    var audience by remember { mutableStateOf("") }
    ImportSignIn(session, actions, "mailchimp", "Mailchimp") { connection, account ->
        PageNote(if (account.isEmpty()) session.contacts("add.mailchimp.connected")
        else session.contacts("add.mailchimp.connectedAs", "account" to account))
        val audiences = readPage(session.route.owner to connection, actions.version) {
            session.get("$SOURCES_ROOT/sessions/" + segment(connection) + "/audiences").rows("choices")
        }
        ClientsRead(session, audiences, actions, session.contacts("import.errors.remoteFailed")) { rows ->
            if (rows.isEmpty()) PageNote(session.contacts("add.mailchimp.noAudiences"))
            else {
                ClientsPicker(session.contacts("add.mailchimp.audience"), audience,
                    listOf("" to session.contacts("add.mailchimp.chooseAudience")) + rows.map {
                        val name = it.clientsLabel()
                        val count = if (it.isNull("count")) name
                        else session.contacts("add.countedChoice", "name" to name, "count" to it.optInt("count"))
                        it.id to count
                    }) { audience = it }
                PageButton(session.contacts("add.continue"), actions.busy == null && audience.isNotEmpty()) {
                    start("import-provider") {
                        clientsBody("kind" to "mailchimp", "sessionId" to connection, "audienceId" to audience)
                    }
                }
            }
        }
    }
    PageNote(session.contacts("add.mailchimp.readOnly"))
}

/** A sign-in to another service: the button, the wait while its window is open, and why it did not work. */
@Composable
private fun ImportSignIn(
    session: PageSession, actions: PageActions, provider: String, service: String,
    connected: @Composable (String, String) -> Unit,
) {
    val handler = LocalUriHandler.current
    var connection by remember(provider) { mutableStateOf("") }
    var address by remember(provider) { mutableStateOf("") }
    var account by remember(provider) { mutableStateOf<String?>(null) }
    var failure by remember(provider) { mutableStateOf("") }
    val signedIn = account
    if (signedIn != null) {
        connected(connection, signedIn)
        return
    }
    val waiting = connection.isNotEmpty() && failure.isEmpty()
    if (failure.isNotEmpty()) PageNote(session.contacts("add.signIn.failed.$failure", "service" to service))
    val label = if (waiting) "add.signIn.waiting" else if (failure.isNotEmpty()) "add.signIn.again"
    else "add.signIn.connect"
    PageButton(session.contacts(label, "service" to service), !waiting && actions.busy == null) {
        actions.submitRecovering("import-connect", session::importFailure) {
            failure = ""
            connection = ""
            val auth = try {
                session.post("$SOURCES_ROOT/$provider/connect", JSONObject())
            } catch (_: PageFailure) {
                failure = "unavailable"
                return@submitRecovering
            }
            val url = Uri.parse(auth.text("authorizeUrl"))
            require(url.scheme == "https" && !url.host.isNullOrBlank() && url.userInfo == null)
            require(segment(auth.text("sessionId")).isNotEmpty())
            connection = auth.text("sessionId")
            address = url.toString()
            runCatching { handler.openUri(address) }
        }
    }
    if (waiting) ClientsLink(session.contacts("add.signIn.open", "service" to service)) { handler.openUri(address) }
    if (waiting) LaunchedEffect(connection) {
        while (true) {
            delay(1_500)
            val data = try {
                session.get("$SOURCES_ROOT/sessions/" + segment(connection))
            } catch (_: PageFailure) {
                failure = "unavailable"
                break
            }
            val status = data.text("status")
            if (status == "pending") continue
            when (status) {
                "authorized" -> account = data.text("account")
                "closed" -> connection = ""
                "expired" -> failure = "expired"
                else -> failure = data.text("failure").ifEmpty { "provider_error" }
            }
            break
        }
    }
}

private suspend fun readContactImportFile(
    resolver: ContentResolver, uri: Uri, extensions: Set<String>,
): JSONObject = withContext(Dispatchers.IO) {
    val name = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
        if (it.moveToFirst()) it.getString(0) else null
    } ?: throw ImportRefusal("source")
    if (name.substringAfterLast('.', "").lowercase() !in extensions) throw ImportRefusal("format")
    val bytes = resolver.openInputStream(uri)?.use { input ->
        val output = java.io.ByteArrayOutputStream()
        val buffer = ByteArray(8192)
        while (true) {
            val read = input.read(buffer)
            if (read == -1) break
            if (output.size() + read > IMPORT_BYTES) throw ImportRefusal("limits")
            output.write(buffer, 0, read)
        }
        output.toByteArray()
    } ?: throw ImportRefusal("source")
    if (bytes.isEmpty()) throw ImportRefusal("empty")
    clientsBody("kind" to "upload", "filename" to name,
        "contentBase64" to Base64.encodeToString(bytes, Base64.NO_WRAP))
}
