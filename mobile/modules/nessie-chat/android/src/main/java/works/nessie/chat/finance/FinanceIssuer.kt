package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import works.nessie.ui.*

private fun issuerFailure(error: Exception): String {
    val denied = (error as? DraftStateError)?.state == "readDenied" || (error as? PageFailure)?.code == "HTTP_403"
    return "financeNativeIssuer." + if (denied) "readDenied" else "unavailable"
}

@Composable
internal fun FinanceIssuer(session: PageSession, sessionId: String) {
    val actions = rememberActions()
    FinanceScreen(session, session.issuer("title"), actions) {
        FinanceSettingsTabs(session, "issuer") { session.active() }
        FinanceRead(session, actions, { session.issuerRead() }, failureKey = ::issuerFailure) { read, current ->
            key(read.target) { IssuerEditor(read, sessionId, current, actions::refresh) }
            IssuerProposals(read, current, actions::refresh)
        }
    }
}

@Composable
private fun IssuerEditor(read: IssuerRead, sessionId: String, current: () -> Boolean, refresh: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val session = read.session
    val journal = remember { IssuerJournal(read.journal(context, sessionId), scope) }
    LaunchedEffect(journal) { journal.restore(read) }
    val files = LocalFinanceFiles.current
    val tab = files.issuerTab ?: session.uri.getQueryParameter("tab") ?: "identity"
    var validate by remember { mutableStateOf(false) }
    val series = tab == "series"
    fun run(mode: JournalMode) = journal.run(read, mode, series, current, refresh)
    if (read.books.entities.rows.isNotEmpty()) Entities(read, journal, tab, current)
    Recovery(read, journal, current, refresh, ::run)
    if (!journal.stored) {
        if (journal.status != "storage") NessieSpinner(label = session.issuer("loading"))
        return
    }
    if (read.conflict(journal.state)) NessieSection(title = session.issuer("changedTitle")) {
        NessieNotice(session.issuer("changedHint"))
        NessieValueRow(session.issuerLabel("legalName"), read.setup.issuer?.draftAt("configuration.business")?.text("legalName").orEmpty())
    }
    if (!read.different(journal.state)) {
        val tabs = listOf("identity", "tax", "appearance", "series")
        NessieTabStrip(tab, {
            if ((it == "series") != series) validate = false
            files.issuerTab = it
        }, tabs.map { NessieTab(it, session.issuer("tabs.$it")) })
        val errors = if (series) issuerSeriesErrors(journal.state.obj("series")) else journal.model.errors()
        val issues = if (validate) errors else emptySet()
        when (tab) {
            "series" -> IssuerSeries(read, journal, issues)
            "tax" -> IssuerTax(read, journal, issues)
            "appearance" -> IssuerAppearance(read, journal, issues, current)
            else -> IssuerIdentity(read, journal, issues)
        }
        if (read.admin && (!series || read.reference != null)) {
            Save(read, journal, series, issues, { files.issuerTab = it }) {
                validate = true
                if (errors.isEmpty()) run(JournalMode.Submit)
            }
        }
    }
    if (journal.state.rows("history").isNotEmpty()) Previous(session, journal)
}

@Composable
private fun Entities(read: IssuerRead, journal: IssuerJournal, tab: String, current: () -> Boolean) {
    val session = read.session
    val entity = read.entity
    val label = session.issuer("entityBar.label")
    val ready = !journal.busy && !journal.saving
    NessieSection(title = session.issuer("entityBar.title")) {
        NessieNotice(session.issuer("entityBar.hint"))
        NessieFormField(label) {
            NessieSelect(label, entity?.id.orEmpty(), { id ->
                val params = mapOf("section" to "issuer", "entityId" to id, "tab" to tab)
                if (current() && ready) {
                    FinanceBusiness.choose(session.route, id)
                    session.open(clientsQuery("/admin/finance", params))
                }
            }, read.books.entities.rows.map { NessieOption(it.id, it.text("name")) }, enabled = ready)
        }
        NessieListRow(session.business("actions.manage"), accessory = NessieRowAccessory.Chevron,
            onClick = { if (current() && ready) session.open(session.settingsAddress("entities")) })
        if (entity != null && read.admin && read.reference == null && journal.editable && !journal.pending &&
            journal.model.text("legalName").isEmpty()) {
            NessieNotice(session.issuer("entityBar.prefillHint", "name" to entity.text("name"),
                "country" to session.issuerRegion(entity.text("countryCode"))))
            NessieButton(session.issuer("entityBar.prefillAction"), {
                journal.change(read, journal.model.prefill(entity, journal.state.getJSONArray("touched")))
            }, enabled = ready)
        }
    }
}

@Composable
private fun Recovery(read: IssuerRead, journal: IssuerJournal, current: () -> Boolean, refresh: () -> Unit, run: (JournalMode) -> Unit) {
    val session = read.session
    NessieSection(title = session.issuer("title")) {
        NessieNotice(session.issuer("intro"))
        if (!read.admin) NessieNotice(session.issuer("viewOnly"))
        if (journal.status.isNotEmpty()) NessieNotice(session.issuer("status." + journal.status))
        if (journal.status == "storage" && journal.state.has("form")) {
            NessieButton(session.issuer("retryStorage"), { journal.persist(read) }, enabled = !journal.saving)
        }
        if (journal.pending && journal.attempt.isNull("receipt")) {
            NessieNotice(session.issuer("pendingHint"))
            if (read.view) NessieButton(session.issuer("check"), { run(JournalMode.Check) }, enabled = journal.ready)
            if (read.admin && !read.different(journal.state) && journal.status != "collision") {
                NessieButton(session.issuer("retryExact"), { run(JournalMode.Retry) }, enabled = journal.ready)
            }
        }
        if (journal.canRebase(read)) NessieButton(session.issuer("reviewLatest"), { journal.rebase(read, current) })
        NessieButton(session.issuer("refresh"), refresh, enabled = !journal.busy && !journal.saving)
    }
}

@Composable
private fun Previous(session: PageSession, journal: IssuerJournal) {
    var history by remember { mutableStateOf(false) }
    NessieSection {
        NessieButton(session.issuer("previousAttempts"), { history = !history })
        if (history) for (row in journal.state.rows("history").asReversed()) {
            val issuer = row.text("operation") == "issuer.configure"
            val title = if (issuer) "savedIssuer" else "savedSeries"
            val saved = if (issuer) row.draftAt("command.configuration.business").text("legalName")
                else row.obj("command").text("prefix")
            val name = if (!issuer && saved.isEmpty()) session.issuer("noPrefix") else saved
            val label = if (name.isEmpty()) session.issuer(title) else session.issuer(title) + " · " + name
            val result = if (row.isNull("receipt")) "historyRefused" else "historyAccepted"
            NessieValueRow(label, session.issuer(result))
        }
    }
}

@Composable
private fun Save(read: IssuerRead, journal: IssuerJournal, series: Boolean, issues: Set<String>, select: (String) -> Unit, save: () -> Unit) {
    val session = read.session
    NessieSection {
        if (!series) NessieNotice(session.issuer("localHint"))
        if (issues.isNotEmpty()) {
            NessieNotice(session.issuer("status.invalid"))
            for (name in issues.sorted()) {
                NessieButton(session.issuer("showErrors") + " · " + session.issuerLabel(name), {
                    val style = IssuerForm.payment + IssuerForm.notes + listOf("accentColor", "defaultDueDays")
                    if (!series) select(when {
                        name in style -> "appearance"
                        name.startsWith("vat") || name.startsWith("uk") -> "tax"
                        else -> "identity"
                    })
                })
            }
        }
        NessieButton(session.issuer(if (series) "createSeries" else "save"), save, variant = NessieButtonVariant.Primary,
            enabled = journal.ready && !journal.pending && !read.conflict(journal.state))
    }
}
