package works.nessie.chat

import android.net.Uri
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collect
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

internal fun clientsQuery(path: String, values: Map<String, String?>): String {
    val builder = Uri.parse(path).buildUpon()
    values.forEach { (key, value) ->
        if (!value.isNullOrEmpty()) builder.appendQueryParameter(key, value)
    }
    return builder.build().toString()
}

internal fun PageSession.clientsQueryValues() =
    uri.queryParameterNames.associateWith { uri.getQueryParameter(it) }

@Composable
internal fun ClientsNativeScreen(
    session: PageSession,
    title: String,
    actions: PageActions,
    read: Read<*>,
    failure: String,
    barActions: List<NessieBarAction> = emptyList(),
    subtitle: String? = null,
    onBack: () -> Unit = { session.emit("back") },
    content: @Composable () -> Unit,
) {
    NessieScreen(topBar = {
        NessieTopBar(title, subtitle = subtitle, actions = barActions, leading = NessieBarLeading.Back(onBack))
    }) {
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        when {
            read.failed && read.value == null -> NessieErrorState(failure, onRetry = actions::refresh)
            read.loading && read.value == null -> NessieSpinner(label = session.copy("Loading…"))
            else -> {
                if (read.failed) NessieErrorState(failure, layout = NessieStateLayout.Inline, onRetry = actions::refresh)
                content()
            }
        }
    }
}

internal const val MAIL_PROGRAMS_PATH = "/settings/security?tab=programs"
internal const val MAIL_API = "/api/v1/comms/mail"
internal fun PageSession.mail(key: String) = copy.text("ClientsMail", key)

internal data class AndroidMailAccount(val source: String, val id: String) {
    val valid get() = source in setOf("gmail", "microsoft", "mailbox") && segment(id).isNotEmpty()
    val endpoint get() = "$MAIL_API/accounts/$source/${segment(id)}"
    val path get() = "/channels/inbox/mail/$source/${segment(id)}"
}

internal fun JSONObject.androidMailAccount() = AndroidMailAccount(text("source"), id)

// Keep navigation and batch identities, never message bodies, during renewal or resize.
private class MailPagination {
    val batch = MailBatch()
    var cursor by mutableStateOf<String?>(null)
    var previous by mutableStateOf<List<String?>>(emptyList())
}

@Composable
internal fun MailPage(session: PageSession) {
    val parts = session.uri.pathSegments
    val tail = when {
        parts.firstOrNull() == "mail" -> parts.drop(1)
        parts == listOf("channels", "inbox", "compose") -> listOf("compose")
        else -> parts.drop(3)
    }
    val account = AndroidMailAccount(tail.getOrElse(0) { "" }, tail.getOrElse(1) { "" })
    HoldLaunchPush(session, tail.getOrNull(2) == "compose")
    val query = session.clientsQueryValues()
    val folder = query["folder"]
    val actions = rememberActions()
    val grantRevision = LocalGrantRevision.current
    var accessEpoch by remember(session.route.owner) { mutableIntStateOf(0) }
    val composeGrant = grantRevision.takeIf { tail.getOrNull(2) == "compose" }
    val directoryKey = Triple(session.route.owner, accessEpoch, composeGrant)
    val directory = readPageWithPolicy(directoryKey, actions.version, clearOnAccessLoss = true) {
        session.page("$MAIL_API/accounts").rows("data")
    }
    // A suspended stream can miss a change without disconnecting. Refresh the
    // directory and all visible list/reader panes through their shared version.
    RefreshVisiblePage(session, directory.loading || actions.busy != null, refresh = actions::refresh)
    val pagination = remember(session.route.owner, session.route.address, directory.denied) { MailPagination() }
    val readable = directory.value?.filter { it.optBoolean("canRead") }?.map { it.androidMailAccount() }?.toSet()
    val latestPagination by rememberUpdatedState(pagination)
    LaunchedEffect(pagination, readable) { readable?.let { pagination.batch.restrictTo(it) } }
    val latestSession by rememberUpdatedState(session)
    LaunchedEffect(session.route.owner, grantRevision, account) {
        var cursor = ""
        while (latestSession.active()) {
            try {
                latestSession.events("/api/v1/messaging/events/stream", cursor).collect { event ->
                    if (event.cursor.isNotEmpty()) cursor = event.cursor
                    if (event.name == "mail.changed") {
                        val change = runCatching { JSONObject(event.data) }.getOrNull()
                        if (change != null && (!account.valid ||
                                change.text("accountId") == account.id && change.text("source") == account.source)) {
                            if (change.optBoolean("accessEnded")) {
                                val lost = AndroidMailAccount(change.text("source"), change.text("accountId"))
                                latestPagination.batch.remove(lost)
                                accessEpoch++
                            }
                            actions.refresh()
                        }
                    }
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                // Authoritative reads remain available during stream interruptions.
            }
            delay(3_000)
            if (latestSession.active()) actions.refresh()
        }
    }
    val list = tail.size <= 2 && tail != listOf("compose")
    var selection by remember(session.route.owner, accessEpoch, directory.denied) {
        mutableStateOf<MailSelectionId?>(null)
    }
    val mailboxes = directory.value.orEmpty()
    val permission = mailboxes.firstOrNull {
        it.androidMailAccount() == selection?.account && it.optBoolean("canRead")
    }
    val reading = selection?.takeIf { permission != null && list }
    LaunchedEffect(permission, selection) {
        if (permission == null && directory.value != null) selection = null
    }
    PageBackHandler(session, enabled = reading != null) { selection = null }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        // Even with a 40% navigation column, a 900 dp tablet has room
        // for a 227 dp message list and 313 dp reader.
        val split = list && maxWidth >= 540.dp
        Row(Modifier.fillMaxSize()) {
            if (split || reading == null) Box(Modifier.weight(if (reading == null) 1f else 0.42f)) {
                // Width changes the layout only. Pushing a new page here would retire the
                // owner of the cursor trail, selection and filter state on a phone.
                MailDestination(session, actions, directory, tail, account, query, folder, pagination, reading) {
                    selection = it
                }
            }
            if (reading != null && permission != null) key(reading) {
                Box(Modifier.weight(0.58f)) {
                    ClientsNativeScreen(session, mailAccountTitle(permission), actions, directory,
                        session.mail("mail.accountsError"), onBack = { selection = null }) {
                        MailThread(session, reading.account, permission, reading.thread, reading.folder, actions) {
                            pagination.batch.forget(setOf(reading))
                            if (selection == reading) selection = null
                            actions.refresh()
                        }
                        PageButton(session.mail("mail.refresh")) { actions.refresh() }
                    }
                }
            }
        }
    }
}

@Composable
private fun MailDestination(
    session: PageSession, actions: PageActions, directory: Read<List<JSONObject>>, tail: List<String>,
    account: AndroidMailAccount, query: Map<String, String?>, folder: String?,
    pagination: MailPagination, reading: MailSelectionId?, onRead: (MailSelectionId?) -> Unit,
) {
    ClientsNativeScreen(session, session.mail("mail.mail"), actions, directory, session.mail("mail.accountsError")) {
        val accounts = directory.value.orEmpty()
        val selected = accounts.firstOrNull { it.androidMailAccount() == account }
        when {
            tail == listOf("compose") -> {
                accounts.filter { it.optBoolean("canCompose") }.forEach { row ->
                    NessieListRow(mailAccountTitle(row), onClick = {
                        session.open(clientsQuery(row.androidMailAccount().path + "/compose", query))
                    })
                }
            }
            tail.size >= 2 && selected == null -> {
                PageNote(session.mail("mail.accountMissing"))
                PageButton(session.mail("mail.chooseAccount")) { session.open("/channels/inbox/all") }
            }
            selected != null && tail.getOrNull(2) == "compose" -> {
                if (selected.optBoolean("canCompose")) MailCompose(session, account, selected, folder, actions)
                else MailAccessProblem(session, selected, composing = true)
            }
            selected != null && !selected.optBoolean("canRead") -> MailAccessProblem(session, selected)
            selected != null && tail.size == 4 && tail[2] == "threads" && segment(tail[3]).isNotEmpty() ->
                MailThread(session, account, selected, tail[3], folder, actions)
            selected != null && tail.size == 3 && segment(tail[2]).isNotEmpty() ->
                MailThread(session, account, selected, tail[2], folder, actions)
            else -> MailList(session, selected, accounts, folder, actions, pagination, reading, onRead)
        }
        // A composing account owns its recovery controls. A directory refresh
        // cannot retry a draft read or check a send receipt.
        if (tail.getOrNull(2) != "compose" || selected?.optBoolean("canCompose") != true) {
            PageButton(session.mail("mail.refresh")) { actions.refresh() }
        }
    }
}

internal fun AndroidMailAccount.settingsPath(shared: Boolean): String {
    val mailbox = source == "mailbox"
    val root = if (mailbox && shared) "/admin/connections/" else "/settings/accounts/"
    return root + (if (mailbox) "mailbox:" else "comms:") + segment(id)
}

private fun JSONObject.mailAccessReason() = when (text("status")) {
    "needs_reauthorization" -> "mail.needReconnect"
    "disabled" -> "mail.accessOff"
    else -> "mail.unavailable"
}

@Composable
private fun MailAccessProblem(session: PageSession, row: JSONObject, composing: Boolean = false) {
    PageNote(session.mail(if (composing) "mail.draftUnavailable" else row.mailAccessReason()))
    val account = row.androidMailAccount()
    if (account.valid) PageButton(session.mail("mail.openSettings")) {
        session.open(account.settingsPath(row.text("scope") == "shared"))
    }
}

private fun mailAccountTitle(row: JSONObject) = row.text("label").ifEmpty { row.text("address") }

@Composable
private fun MailList(
    session: PageSession, selected: JSONObject?, accounts: List<JSONObject>, folder: String?, actions: PageActions,
    pagination: MailPagination, reading: MailSelectionId?, onRead: (MailSelectionId?) -> Unit,
) {
    val account = selected?.androidMailAccount()
    val route = account?.path ?: "/channels/inbox/all"
    val query = session.clientsQueryValues()
    var search by remember(route, folder, query["query"]) { mutableStateOf(query["query"].orEmpty()) }
    val cursor = pagination.cursor
    val previous = pagination.previous
    var showFolders by remember(route) { mutableStateOf(false) }
    val filters = listOf("all" to session.mail("mail.all"), "unread" to session.mail("mail.unread"),
        "flagged" to session.copy("Flagged"), "files" to session.copy("Files"))
    val filter = query["filter"]?.takeIf { item -> filters.any { it.first == item } } ?: "all"
    val searchArgs = mailSearchArgs(query, filter)
    val path = clientsQuery((account?.endpoint ?: "$MAIL_API/inbox") + "/threads", searchArgs + mapOf(
        "folder" to folder, "cursor" to cursor, "pageSize" to "25",
    ))
    val result = readPageWithPolicy(path, actions.version, clearOnAccessLoss = true) { session.get(path) }
    if (result.denied) SideEffect { pagination.batch.reset() }
    if (account != null) PageButton(session.mail("mail.all")) { session.open("/channels/inbox/all") }
    for (row in accounts) {
        val ref = row.androidMailAccount()
        if (ref == account || !ref.valid) continue
        val readable = row.optBoolean("canRead")
        val shared = row.text("scope") == "shared"
        val context = listOfNotNull(
            row.text("address").takeIf { it.isNotEmpty() && it != mailAccountTitle(row) },
            session.mail(if (shared) "mail.scopeShared" else "mail.scopePersonal"),
            if (readable) null else session.mail(row.mailAccessReason()),
        )
        NessieListRow(mailAccountTitle(row), subtitle = context.joinToString(" · "), subtitleLines = 4,
            onClick = { session.open(if (readable) ref.path else ref.settingsPath(shared)) })
    }
    if (accounts.isEmpty()) PageNote(session.mail("mail.noAccounts"))
    if (account == null) {
        NessieMenu(listOf(listOf(
            NessieMenuItem(session.mail("mail.provider.gmail")) { session.open("/settings/google") },
            NessieMenuItem(session.mail("connect.other")) { session.open("/settings/accounts?tab=mail") },
        )), session.mail("connect.question")) { PageNote(session.mail("mail.connectOwn")) }
        if (accounts.isNotEmpty()) PageButton(session.mail("mail.aiApps")) { session.open(MAIL_PROGRAMS_PATH) }
    } else {
        val settings = account.settingsPath(selected?.text("scope") == "shared")
        NessieMenu(listOf(listOf(
            NessieMenuItem(session.mail("mail.refresh")) { actions.refresh() },
            NessieMenuItem(session.mail("mail.openSettings")) { session.open(settings) },
            NessieMenuItem(session.mail("mail.aiApps")) { session.open(MAIL_PROGRAMS_PATH) },
        )), session.copy("More actions")) { PageNote(session.copy("More actions")) }
    }
    if (selected?.optBoolean("canCompose") ?: accounts.any { it.optBoolean("canCompose") }) {
        PageButton(session.mail("mail.newEmail")) {
            session.open(clientsQuery((account?.path ?: "/channels/inbox/mail") + "/compose",
                mapOf("folder" to folder)))
        }
    }
    if (account != null) {
        PageButton(folder ?: session.mail("inbox")) { showFolders = !showFolders }
        if (showFolders) MailFolders(session, account, actions) { id ->
            session.open(clientsQuery(route, query + ("folder" to id)))
        }
    }
    NessieTextField(search, {
        search = it
        if (it.isEmpty() && !query["query"].isNullOrEmpty()) {
            session.open(clientsQuery(route, query - "query"))
        }
    }, session.mail("mail.search"), onSubmit = {
        session.open(clientsQuery(route, query + ("query" to search.trim().ifEmpty { null })))
    })
    MailRefinements(session, query) { values ->
        if (values == null) search = ""
        val base = query - mailRefinements.keys - "query"
        session.open(clientsQuery(route, if (values == null) base else base + values + ("query" to search.trim())))
    }
    val label = filters.first { it.first == filter }.second
    NessieMenu(listOf(filters.map { (choice, title) ->
        NessieMenuItem(title, isSelected = choice == filter) {
            session.open(clientsQuery(route, query + ("filter" to choice.takeUnless { it == "all" })))
        }
    }), session.mail("mail.filter")) { PageNote(label) }
    if (result.failed) NessieErrorState(session.mail("mail.loadMailboxError"), onRetry = actions::refresh)
    if (result.loading && result.value == null) NessieSpinner(label = session.copy("Loading…"))
    result.value?.let { data ->
        val rows = data.rows("items")
        if (rows.isEmpty()) PageNote(session.mail(when {
            query["query"] != null -> "mail.emptySearch"
            filter == "unread" -> "mail.emptyUnread"
            else -> "mail.emptyAll"
        }))
        MailThreadRows(session, rows, accounts, account, folder, cursor, pagination.batch, actions, reading, onRead)
        if (previous.isNotEmpty()) PageButton(session.mail("mail.previous"), actions.busy == null) {
            pagination.cursor = previous.last()
            pagination.previous = previous.dropLast(1)
        }
        data.text("nextCursor").takeIf { it.isNotEmpty() && it != cursor }?.let { next ->
            PageButton(session.mail("mail.next"), actions.busy == null) {
                pagination.previous = previous + cursor
                pagination.cursor = next
            }
        }
    }
}

@Composable
internal fun MailFolders(session: PageSession, account: AndroidMailAccount, actions: PageActions, pick: (String) -> Unit) {
    val route = account.endpoint + "/folders"
    val result = readPageWithPolicy(route, actions.version, clearOnAccessLoss = true) { session.get(route) }
    if (result.failed) NessieErrorState(session.mail("mail.loadMailboxError"), onRetry = actions::refresh)
    result.value?.rows("folders")?.filter { it.optBoolean("selectable", true) }?.forEach { row ->
        val id = row.id.ifEmpty { row.text("folderId") }
        if (id.isNotBlank()) NessieListRow(row.text("name").ifEmpty { row.text("label") }, onClick = { pick(id) })
    }
}

private val mailRefinements = linkedMapOf(
    "from" to "From", "to" to "To", "subject" to "Subject", "since" to "Since (YYYY-MM-DD)",
)

@Composable
private fun MailRefinements(
    session: PageSession, query: Map<String, String?>, apply: (Map<String, String>?) -> Unit,
) {
    val t = session.copy
    var fields by remember(query) {
        mutableStateOf(mailRefinements.keys.associateWith { query[it].orEmpty() })
    }
    var expanded by remember(query) { mutableStateOf(fields.values.any(String::isNotBlank)) }
    NessieDisclosure(t("Search filters"), expanded, { expanded = it }) {
        for ((key, title) in mailRefinements) {
            NessieFormField(t(title)) {
                NessieTextField(fields[key].orEmpty(), { fields = fields + (key to it) }, t(title),
                    maxLength = if (key == "since") 40 else 200)
            }
        }
        PageButton(t("Apply filters")) { apply(fields.mapValues { it.value.trim() }) }
        PageButton(t("Clear")) {
            fields = emptyMap()
            expanded = false
            apply(null)
        }
    }
}

internal fun mailSearchArgs(params: Map<String, String?>, filter: String): Map<String, String?> {
    val query = params["query"].orEmpty()
    val fields = mutableMapOf<String, String?>("filter" to filter.takeUnless { it == "all" })
    val terms = mutableListOf<String>()
    for (token in query.trim().split(Regex("\\s+")).filter(String::isNotBlank)) {
        val key = token.substringBefore(':').lowercase()
        val value = token.substringAfter(':', "")
        when {
            value.isNotEmpty() && key in setOf("from", "to", "subject", "since", "before") && key !in fields ->
                fields[key] = value.take(if (key == "since" || key == "before") 40 else 200)
            token.equals("is:unread", true) -> fields["filter"] = "unread"
            token.lowercase() in setOf("is:flagged", "is:starred") -> fields["filter"] = "flagged"
            token.lowercase() in setOf("has:file", "has:attachment") -> fields["filter"] = "files"
            else -> terms.add(token)
        }
    }
    for (key in mailRefinements.keys) {
        val value = params[key]?.trim().orEmpty()
        if (value.isNotEmpty()) fields[key] = value.take(if (key == "since") 40 else 200)
    }
    fields["query"] = terms.joinToString(" ").take(500)
    return fields
}

internal fun mailThreadBody(thread: String, action: String, folder: String?, target: String? = null) =
    mailThreadBody(listOf(thread), action, folder, target)

internal fun mailThreadBody(threads: List<String>, action: String, folder: String?, target: String? = null) =
    JSONObject().put("threadIds", JSONArray(threads)).put("action", action).apply {
        folder?.let { put("folder", it) }
        target?.let { put("targetFolder", it) }
    }
