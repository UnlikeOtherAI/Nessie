package works.nessie.chat

import android.os.SystemClock
import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

internal fun PageSession.summaryText(name: String, vararg fields: Pair<String, Any?>) =
    finance("financeNativeSummary." + name, *fields)

@Composable
internal fun FinanceHome(session: PageSession, sessionId: String) {
    val actions = rememberActions()
    FinanceScreen(session, session.finance("title"), actions) {
        FinanceRead(session, actions, { session.financeHome() }, accessDoorway = true) { home, current ->
            val open: (String) -> Unit = { if (current()) session.open(it) }
            if (home.entities.visible) FinanceEntityStrip(session, home.entities, open)
            if (home.failed) NessieErrorState(session.summaryText("state.unavailable"),
                layout = NessieStateLayout.Inline, onRetry = actions::refresh)
            if (home.entities.invalid) {
                NessieErrorState(session.summaryText("state.invalid"), layout = NessieStateLayout.Inline)
            } else FinanceDashboard(session, sessionId, home, current, open)
        }
    }
}

@Composable
internal fun FinanceLink(label: String, path: String, open: (String) -> Unit) {
    val leave = financeLeave()
    NessieListRow(label, accessory = NessieRowAccessory.Chevron, onClick = { leave { open(path) } })
}

@Composable
private fun FinanceEntityStrip(session: PageSession, entities: FinanceEntities, open: (String) -> Unit) {
    val manage = "/admin/finance?section=entities"
    if (entities.rows.isEmpty()) {
        NessiePageMargin { NessieButton(session.finance("entities.actions.add"), { open(manage) }) }
        return
    }
    var showing by remember { mutableStateOf(false) }
    fun label(row: JSONObject) = row.text("name") + " · " + row.text("countryCode") + " · " + row.text("currency")
    val detail = entities.rows.firstOrNull { it.id == entities.id }?.let(::label)
    NessieSection {
        NessieDisclosure(session.finance("entities.title"), showing, { showing = it }, detail = detail) {
            if (entities.rows.size > 1 || entities.id == null) {
                NessieSelect(session.finance("cash.choose"), entities.id.orEmpty(),
                    { FinanceBusiness.choose(session.route, it); open("/finance/live?entityId=" + it) },
                    entities.rows.map { NessieOption(it.id, label(it)) })
            }
            if (entities.id != null) {
                FinanceLink(session.finance("entities.actions.invoiceSettings"),
                    entities.path("/admin/finance?section=issuer"), open)
                FinanceLink(session.finance("compliance.actions.openCompliance"),
                    entities.path("/finance/live/compliance"), open)
            }
            FinanceLink(session.finance("entities.actions.manage"), entities.path(manage), open)
        }
    }
}

@Composable
private fun FinanceDashboard(
    session: PageSession, sessionId: String, home: FinanceHomeData, current: () -> Boolean, open: (String) -> Unit,
) {
    val path = home.entities::path
    val add = path("/finance/live/cash/receipts/edit/receipt")
    val drafts = path("/finance/live/invoices?tab=drafts")
    if (home.drafts?.obj("actions")?.optBoolean("create") == true && (home.settings != null || home.ledgerId != null)) {
        val books = FinanceBooks(home.entities, home.context, home.drafts, home.failed)
        NewFinanceDraft(session, sessionId, books, current)
    }
    if (home.first) {
        if (home.canWrite) NessieSection(title = session.summaryText("setup.account")) {
            FinanceLink(session.finance("cash.action.account"), path("/finance/live/cash/accounts/edit/account"), open)
        }
        if (home.canWrite || home.canImport) NessieSection(title = session.summaryText("setup.expense")) {
            if (home.canWrite) FinanceLink(session.finance("cash.action.receipt"), add, open)
            if (home.canImport) FinanceLink(session.finance("cash.action.import"),
                path("/finance/live/cash/reconciliation/import"), open)
        }
        if (home.canSetIssuer) NessieSection(title = session.summaryText("setup.invoice")) {
            FinanceLink(session.summaryText("settingsDoor"), path("/admin/finance?section=issuer"), open)
        }
    } else if (home.own) {
        if (!home.failed) NessiePageMargin { NessieNotice(session.summaryText("ownOnly")) }
        NessieSection { FinanceLink(session.summaryText("myDesk"), path(EMPLOYEE), open) }
    } else {
        if (home.canWrite) NessiePageMargin {
            NessieButton(session.finance("cash.action.receipt"), { open(add) }, fullWidth = true)
        }
        FinanceHomeCash(session, home, open)
        if (home.settings == null && home.ledgerId == null) NessieSection {
            if (home.drafts != null) FinanceLink(session.summaryText("drafts"), drafts, open)
            if (home.ledger != null) FinanceLink(session.finance("ledger.title"), path("/finance/live/general-ledger"), open)
            if (home.drafts == null && home.ledger == null) NessieNotice(session.summaryText("state.noLedger"))
        }
        if (home.balances) {
            val ledger = requireNotNull(home.ledgerId)
            val schedule = home.allows("forecast") && home.allows("issuer")
            key(ledger, schedule) {
                FinanceRead(session, rememberActions(), {
                    readRecordFinanceBalances(session, null, ledger, SystemClock.elapsedRealtime() + 30_000, schedule)
                }, accessDoorway = true) { value, _ -> RecordFinanceBalances(session, value, team = true) }
            }
        }
    }
}

@Composable
private fun FinanceHomeCash(session: PageSession, home: FinanceHomeData, open: (String) -> Unit) {
    val path = home.entities::path
    home.cash?.let { cash ->
        val receipts = cash.getInt("awaitingEntry")
        val bank = cash.getInt("unmatchedLines")
        if (receipts == 0 && bank == 0) {
            NessiePageMargin { NessieNotice(session.summaryText("cashClear")) }
        } else NessieSection(title = session.summaryText("toDo")) {
            if (receipts > 0) FinanceLink(session.summaryText("awaitingEntry", "count" to receipts),
                path("/finance/live/cash/receipts?status=unposted"), open)
            if (bank > 0) FinanceLink(session.summaryText("unmatchedLines", "count" to bank),
                path("/finance/live/cash/reconciliation?tab=unmatched"), open)
        }
    }
    home.overview?.let {
        FinanceCashBalances(session, it)
        NessieSection { FinanceLink(session.finance("menu.reports"), path("/finance/live/cash/reports"), open) }
    }
}

@Composable
internal fun FinanceCashBalances(session: PageSession, overview: JSONObject) {
    val locale = session.copy.locale
    val rows = overview.rows("balances")
    NessieSection(title = session.finance("cashReports.cashBalances")) {
        NessieNotice(session.finance("cashReports.balanceDate", "date" to financeDay(overview.text("through"), locale)))
        if (rows.isEmpty()) NessieNotice(session.finance("cashReports.noAccounts"))
        for (row in rows) NessieValueRow(row.text("currency"), financeAmount(row, locale))
    }
}
