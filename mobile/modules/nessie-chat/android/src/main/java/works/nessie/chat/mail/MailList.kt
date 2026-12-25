package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private val degradedReasons = setOf(
    "needs_reauthorization", "disabled", "no_read_access", "rate_limited", "timeout", "stale_cursor",
    "unsupported_filter", "unavailable", "upstream_error",
)

/** The mailboxes All Inboxes could not read just now, each with why, and Reconnect where that helps. */
@Composable
private fun MailDegraded(session: PageSession, missing: List<JSONObject>, accounts: List<JSONObject>) {
    if (missing.isEmpty()) return
    val sentences = missing.map { row ->
        val reason = row.text("reason").takeIf { it in degradedReasons } ?: "unknown"
        row.text("label") + ": " + session.mail("inbox.degradedReasons.$reason")
    }
    NessieNotice(
        sentences.joinToString("\n"), title = session.mail("inbox.degradedBannerHeading"), tone = NessieTone.Warning,
    ) {
        for (row in missing.filter { it.text("reason") == "needs_reauthorization" }) {
            val ref = AndroidMailAccount(row.text("source"), row.text("accountId"))
            val account = accounts.firstOrNull { it.androidMailAccount() == ref } ?: continue
            NessieLink(session.mail("mail.reconnect") + " · " + mailAccountTitle(account), {
                session.open(account.mailSettingsPath())
            })
        }
    }
}

@Composable
internal fun MailList(
    session: PageSession, selected: JSONObject?, accounts: List<JSONObject>, folder: String?, actions: PageActions,
    pagination: MailPagination, reading: MailSelectionId?, onFailed: () -> Unit, onRead: (MailSelectionId?) -> Unit,
) {
    val account = selected?.androidMailAccount()
    val route = account?.path ?: "/channels/inbox/all"
    val query = session.clientsQueryValues()
    var typed by remember(route, folder, query["query"]) { mutableStateOf(query["query"].orEmpty()) }
    var showFolders by remember(route) { mutableStateOf(false) }
    if (account != null) PageButton(session.mail("mail.all")) { session.open("/channels/inbox/all") }
    MailAccountRows(session, accounts, account)
    if (accounts.isEmpty()) {
        MailNoAccounts(session, actions)
        return
    }
    var asking by remember(route, folder) { mutableStateOf(false) }
    if (asking) {
        val about = selected?.let { MailQuestion(mailAccountTitle(it), it.text("source"), folder) } ?: MailQuestion()
        MailAskAgent(session, about) { asking = false }
    }
    val settings = if (selected == null) NessieMenuItem(session.mail("mail.mailboxes"), NessieIconName.Mailboxes) {
        session.open("/mail")
    } else NessieMenuItem(session.mail("mail.openSettings"), NessieIconName.Settings) {
        session.open(selected.mailSettingsPath())
    }
    NessieMenu(listOf(listOf(
        NessieMenuItem(session.mail("help.askAgent"), NessieIconName.Sparkles) { asking = true },
        NessieMenuItem(session.mail("mail.refresh"), NessieIconName.Refresh) { actions.refresh() },
        settings,
        NessieMenuItem(session.mail("mail.aiApps"), NessieIconName.Apps) { session.open(MAIL_PROGRAMS_PATH) },
    )), session.copy("More actions")) { PageNote(session.copy("More actions")) }
    if (selected?.optBoolean("canCompose") ?: accounts.any { it.optBoolean("canCompose") }) {
        PageButton(session.mail("mail.newEmail")) {
            session.open(clientsQuery((account?.path ?: "/channels/inbox/mail") + "/compose",
                mapOf("folder" to folder)))
        }
    }
    if (account == null && accounts.none { it.optBoolean("canRead") }) return
    if (account != null) {
        PageButton(mailFolderTitle(session, account, actions, folder)) { showFolders = !showFolders }
        if (showFolders) MailFolders(session, account, actions, folder ?: "INBOX") { id ->
            session.open(clientsQuery(route, query + ("folder" to id)))
        }
    }
    NessieTextField(typed, {
        typed = it
        if (it.isEmpty() && !query["query"].isNullOrEmpty()) {
            session.open(clientsQuery(route, query - "query"))
        }
    }, session.mail("mail.search"), onSubmit = {
        session.open(clientsQuery(route, query + ("query" to typed.trim().ifEmpty { null })))
    })
    MailRefinements(session, query) { values ->
        if (values == null) typed = ""
        val base = query - mailRefinements.keys - "query"
        session.open(clientsQuery(route, if (values == null) base else base + values + ("query" to typed.trim())))
    }
    val filters = listOf("all" to session.mail("mail.all"), "unread" to session.mail("mail.unread"),
        "flagged" to session.copy("Flagged"), "files" to session.copy("Files"))
    val filter = query["filter"]?.takeIf { item -> filters.any { it.first == item } } ?: "all"
    NessieMenu(listOf(filters.map { (choice, title) ->
        NessieMenuItem(title, isSelected = choice == filter) {
            session.open(clientsQuery(route, query + ("filter" to choice.takeUnless { it == "all" })))
        }
    }), session.mail("mail.filter")) { PageNote(filters.first { it.first == filter }.second) }
    val search = mailSearchArgs(query, filter)
    MailListRows(session, selected, accounts, folder, actions, pagination, reading, search, onFailed, onRead)
}

@Composable
private fun MailListRows(
    session: PageSession, selected: JSONObject?, accounts: List<JSONObject>, folder: String?, actions: PageActions,
    pagination: MailPagination, reading: MailSelectionId?, search: Map<String, String?>, onFailed: () -> Unit,
    onRead: (MailSelectionId?) -> Unit,
) {
    val account = selected?.androidMailAccount()
    val cursor = pagination.cursor
    val previous = pagination.previous
    val path = clientsQuery((account?.endpoint ?: "$MAIL_API/inbox") + "/threads", search + mapOf(
        "folder" to folder, "cursor" to cursor, "pageSize" to "25",
    ))
    val result = readPageWithPolicy(path, actions.version, clearOnAccessLoss = true) { session.readMail(path) }
    if (result.denied) SideEffect { pagination.batch.reset() }
    val latestFailure by rememberUpdatedState(onFailed)
    LaunchedEffect(path, result.failed) { if (result.failed) latestFailure() }
    if (result.failed) {
        NessieErrorState(
            session.mail("mail.loadMailboxError"),
            layout = if (result.value == null) NessieStateLayout.Page else NessieStateLayout.Inline,
            onRetry = actions::refresh,
        )
        if (selected != null) {
            PageButton(session.mail("mail.checkMailboxSettings")) { session.open(selected.mailSettingsPath()) }
        }
    }
    if (result.loading && result.value == null) NessieSpinner(label = session.copy("Loading…"))
    result.value?.let { data ->
        MailDegraded(session, data.rows("degraded"), accounts)
        val rows = data.rows("items")
        if (rows.isEmpty()) NessieEmptyState(session.mail(mailEmptyText(search)), icon = NessieIconName.Inbox)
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

/** Why a list is empty: nothing matches the search, nothing has the mark, or there is no mail. */
internal fun mailEmptyText(search: Map<String, String?>): String = when {
    search.any { (key, value) -> key != "filter" && !value.isNullOrEmpty() } -> "mail.emptySearch"
    search["filter"] == "unread" -> "mail.emptyUnread"
    search["filter"] == "flagged" -> "mail.filters.emptyFlagged"
    search["filter"] == "files" -> "mail.filters.emptyFiles"
    else -> "mail.emptyAll"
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
