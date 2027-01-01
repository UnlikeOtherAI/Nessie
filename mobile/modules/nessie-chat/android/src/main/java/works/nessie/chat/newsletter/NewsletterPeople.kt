package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

internal fun newsletterFailureKey(code: String): String? = when (code) {
    "NEWSLETTER_ADDRESS_INVALID" -> "recipients.failures.addressInvalid"
    "NEWSLETTER_CONNECTION_LOST" -> "recipients.failures.connectionLost"
    "NEWSLETTER_OUTCOME_UNKNOWN" -> "recipients.failures.outcomeUnknown"
    else -> null
}

// The record reader resolves the CRM team key against the selected team's authority.
internal fun marketingRecordPath(reference: JSONObject): String? {
    val parts = listOf("provider", "teamKey", "recordId").map { reference.text(it) }
    if (parts.first() !in setOf("deepcrm", "hubspot") ||
        parts.any { it.isBlank() || it == "." || it == ".." }) return null
    return "/comms/customers/" + parts.joinToString("/") { segment(it) }
}

@Composable
internal fun NewsletterSenderLink(session: PageSession, signup: Boolean = false) {
    val title = newsletterCopy(session, if (signup) "forms.setup.sender.connect" else "setup.noSenderLink")
    ClientMarketingLink(title) { session.open("/admin/email-addresses") }
}

@Composable
internal fun NewsletterPeople(
    session: PageSession, path: String, signup: Boolean, counts: JSONObject?, actions: PageActions,
) {
    val prefix = if (signup) "forms.signups." else "recipients."
    fun label(key: String) = newsletterCopy(session, prefix + key)
    val filters = if (signup) listOf("all", "pending", "confirmed", "added", "blocked")
        else listOf("all", "opened", "unopened", "clicked", "bounced", "unsubscribed")
    val base = if (signup) "$path/signups" else "$path/recipients"
    var filter by remember(base) { mutableStateOf(session.clientsParam("show").takeIf { it in filters } ?: "all") }
    var search by remember(base) { mutableStateOf(session.clientsParam("q").take(200)) }
    var query by remember(base) { mutableStateOf(search) }
    ClientMarketingChoice(label("filterLabel"), filter, filters.map {
        it to newsletterFilterTitle(session, prefix, it, counts, signup)
    }) { filter = it }
    ClientMarketingField(label("search"), search, { search = it.take(200) })
    PageButton(label("search")) { query = search.trim() }
    key(base, filter, query, LocalGrantRevision.current) {
        val nobody = signup && counts != null &&
            listOf("added", "blocked", "confirmed", "pending").all { counts.optInt(it) == 0 }
        NewsletterPeoplePage(session, base, signup, filter, query, nobody, actions)
    }
}

@Composable
private fun NewsletterPeoplePage(
    session: PageSession, base: String, signup: Boolean, filter: String, query: String, nobody: Boolean,
    actions: PageActions,
) {
    var notice by remember { mutableStateOf("") }
    // Pages are counted, not held, so a refresh while the campaign sends keeps everything already shown.
    var pages by remember { mutableIntStateOf(1) }
    val read = readPageWithPolicy(listOf(base, filter, query), actions.version, clearOnAccessLoss = true) {
        outreachPages(session, clientMarketingQuery(base, "filter" to filter, "q" to query), "rows", pages)
    }
    if (read.failed) NessieErrorState(formsCopy(session, "loadFailedOne"), onRetry = { actions.refresh() })
    if (read.initialLoading) NessieSpinner(label = session.copy("Loading…"))
    if (read.accessLost) {
        LaunchedEffect(Unit) {
            pages = 1
            notice = ""
        }
        return
    }
    if (notice.isNotEmpty()) PageNote(notice)
    val rows = read.value?.rows.orEmpty()
    val prefix = if (signup) "forms.signups." else "recipients."
    read.value?.let { PageNote(newsletterShowing(session, prefix, rows.size, it.total)) }
    val empty = prefix + if (nobody) "nobodyYet" else "empty"
    if (read.value != null && rows.isEmpty()) NessieEmptyState(newsletterCopy(session, empty))
    NessieSection {
        for (row in rows) key(row.id) {
            val name = row.clientMarketingLabel()
            val state = if (signup) newsletterCopy(session, "forms.signups.states." + row.text("state"))
                else newsletterCopy(session, "outcomes." + row.text("outcome"))
            var expanded by remember { mutableStateOf(false) }
            NessieDisclosure(name, expanded, { expanded = it }, detail = state) {
                PageNote(row.text("email"))
                if (signup) SignupDetails(session, base, row, actions) { notice = it }
                else RecipientDetails(session, row)
                marketingRecordPath(row.obj("record"))?.let { target ->
                    PageButton(newsletterCopy(session, "recipients.openContact", "name" to name)) {
                        session.open(target)
                    }
                }
            }
        }
    }
    if (read.value?.next?.isNotEmpty() == true) {
        PageButton(newsletterCopy(session, "recipients.more"), !read.loading) {
            pages++
            actions.refresh()
        }
    }
}

@Composable
private fun RecipientDetails(session: PageSession, row: JSONObject) {
    fun label(key: String) = newsletterCopy(session, key)
    val integer = java.text.NumberFormat.getIntegerInstance(session.copy.locale)
    for (field in listOf("opens", "clicks")) {
        NessieValueRow(label("recipients.$field"), integer.format(row.optInt(field)))
    }
    val last = row.text("lastActivityAt")
    if (last.isNotEmpty()) NessieValueRow(label("recipients.lastActivity"), session.copy.date(last))
    val failure = row.text("failure")
    if (failure.isNotBlank() && row.text("outcome") in listOf("failed", "bounced")) {
        PageNote(newsletterFailureKey(failure)?.let { label(it) } ?: failure)
    }
    val bounce = row.text("bounce")
    if (bounce.isNotEmpty()) PageNote(label("recipients.bounce.$bounce"))
    row.optJSONObject("unsubscribe")?.let { unsubscribe ->
        PageNote(label("recipients.scope." + unsubscribe.text("scope")))
        val reason = unsubscribe.text("reason")
        if (reason.isNotEmpty()) PageNote(label("reasons.$reason"))
    }
}

@Composable
private fun SignupDetails(
    session: PageSession, base: String, row: JSONObject, actions: PageActions, notify: (String) -> Unit,
) {
    fun label(key: String) = newsletterCopy(session, "forms.$key")
    PageNote(newsletterSignupDetail(session, row))
    NessieValueRow(label("signups.signedUp"), session.copy.date(row.text("createdAt")))
    NessieValueRow(label("signups.from"), newsletterSignupSource(session, row))
    FormLocation(session, row)
    for (flag in row.newsletterItems("flags").filterIsInstance<String>()) PageNote(label("signups.flags.$flag"))
    val path = "$base/" + segment(row.id)
    val email = row.text("email")
    if (row.text("state") == "pending") PageButton(label("signups.resend"), actions.busy == null) {
        actions.newsletter(session, "resend") {
            session.post("$path/resend", JSONObject())
            notify(newsletterCopy(session, "forms.signups.resent", "email" to email))
            actions.refresh()
        }
    }
    var removing by remember { mutableStateOf(false) }
    PageButton(label("remove.confirm"), actions.busy == null) { removing = true }
    NessieConfirm(
        isPresented = removing,
        title = newsletterCopy(session, "forms.remove.title", "email" to email),
        message = label(if (row.text("state") == "added") "remove.bodyAdded" else "remove.body"),
        confirmTitle = label("remove.confirm"), cancelTitle = formsCopy(session, "actions.cancel"),
        onDismiss = { removing = false },
        onConfirm = {
            actions.newsletter(session, "remove") {
                session.exchange(path, "DELETE", clientMarketingBody("delete" to true))
                notify("")
                actions.refresh()
            }
        },
    )
}
