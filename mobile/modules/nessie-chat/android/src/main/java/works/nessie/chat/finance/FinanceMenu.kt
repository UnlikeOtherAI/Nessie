package works.nessie.chat

import androidx.compose.runtime.Composable
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import org.json.JSONObject
import works.nessie.ui.*

private data class FinanceMenuData(
    val home: FinanceHomeData, val payroll: JSONObject?, val clients: Boolean,
    val settings: String?, val failed: Boolean,
)

private suspend fun PageSession.financeMenu(superAdmin: Boolean) = coroutineScope {
    val books = async { financeHome(includeReports = false) }
    val payroll = async { source("payroll/access", anyBusiness = true) }
    val clientTask = async { source(true) { get("$FINANCE_API/clients/capabilities") } }
    val home = books.await()
    var settings = when {
        home.settings != null -> "banks"
        home.canSetIssuer -> "issuer"
        home.ledger != null -> "ledger"
        else -> null
    }
    val setupTask = async { source("payroll/setup", settings == null, anyBusiness = true) }
    val accessTask = async {
        source(settings == null && !superAdmin) {
            get("$FINANCE_API/access").also { require(it.text("teamId") == route.team) }
        }
    }
    val client = clientTask.await()
    val caps = client.data
    val binding = caps?.optJSONObject("binding")
    val directory = caps?.text("state") == "ready" && binding?.text("organizationId") == route.organization &&
        binding.text("teamId") == route.team && caps.rows("roles").any { it.text("state") == "ready" }
    val crm = async { source(!directory) { get("/api/v1/comms/crm-authorities") } }
    val setup = setupTask.await()
    val access = accessTask.await()
    if (settings == null && setup.data != null) settings = "employers"
    if (settings == null && (superAdmin || access.data?.cardStrings("roles")?.isNotEmpty() == true)) settings = "access"
    val config = crm.await()
    val configure = config.data?.rows("teams")?.any { it.id == route.team && it.optBoolean("canConfigure") } == true
    val pay = payroll.await()
    val failed = home.failed || listOf(client, config, pay, setup, access).any { it.failed }
    FinanceMenuData(home, pay.data, directory || configure, settings, failed)
}

@Composable
internal fun FinanceMenu(session: PageSession, superAdmin: Boolean) {
    val actions = rememberActions()
    FinanceScreen(session, session.finance("title"), actions) {
        FinanceRead(session, actions, { session.financeMenu(superAdmin) }) { data, current ->
            if (data.failed) NessieErrorState(session.summaryText("state.unavailable"),
                layout = NessieStateLayout.Inline, onRetry = actions::refresh)
            MenuSections(session, data) { path ->
                if (current()) {
                    val entities = data.home.entities
                    session.open(if (entities.invalid) path + (if ('?' in path) "&" else "?") + "entityId="
                        else entities.path(path))
                }
            }
        }
    }
}

@Composable
private fun MenuSections(session: PageSession, data: FinanceMenuData, open: (String) -> Unit) {
    val home = data.home
    val pay = data.payroll
    val cash = home.settings != null
    val root = "/finance/live"
    NessieSection {
        FinanceLink(session.finance("menu.overview"), root, open)
        FinanceLink(session.summaryText("myDesk"), "$root/me", open)
    }
    if (cash) NessieSection(title = session.summaryText("groups.cash")) {
        FinanceLink(session.finance("menu.receipts"), "$root/cash/receipts", open)
        FinanceLink(session.finance("menu.transactions"), "$root/cash/transactions", open)
        FinanceLink(session.finance("menu.accounts"), "$root/cash/accounts", open)
        FinanceLink(session.summaryText("suppliersAndBills"), "$root/cash/suppliers", open)
        FinanceLink(session.finance("cash.reconciliation"), "$root/cash/reconciliation", open)
    }
    val invoices = home.allows("invoice")
    if (invoices || home.drafts != null || home.allows("credit") || home.allows("settlement") || data.clients) {
        NessieSection(title = session.summaryText("groups.sales")) {
            if (invoices || home.drafts != null) FinanceLink(session.summaryText("invoices"),
                if (invoices) "$root/invoices" else "$root/invoices?tab=drafts", open)
            if (home.allows("credit")) FinanceLink(session.summaryText("credits"), "$root/credits", open)
            if (home.allows("settlement")) FinanceLink(session.summaryText("settlements"), "$root/settlements", open)
            if (data.clients) FinanceLink(session.finance("shell.navigation.comms"), "$root/clients", open)
        }
    }
    val runs = pay?.optBoolean("runsVisible") == true
    val people = pay?.optBoolean("peopleVisible") == true
    if (runs || people) NessieSection(title = session.summaryText("groups.people")) {
        val actions = pay?.cardStrings("actions").orEmpty()
        val terms = "edit" in actions && "terms" in pay?.cardStrings("allowedCommands").orEmpty()
        if (runs) FinanceLink(session.finance("financePayroll.payroll"), "$root/payroll", open)
        if (people) FinanceLink(session.finance("financePayroll.people"), "$root/payroll/people", open)
        if (runs && people && (terms || "export" in actions)) {
            FinanceLink(session.finance("payrollTime.title"), "$root/payroll/time", open)
        }
    }
    val month = cash || pay?.optBoolean("canExportPapers") == true
    if (month || home.ledger != null) NessieSection(title = session.summaryText("groups.books")) {
        if (month) FinanceLink(session.finance("cashReports.monthEnd"), "$root/month-end", open)
        if (cash) {
            FinanceLink(session.finance("compliance.navLabel"), "$root/compliance", open)
            FinanceLink(session.finance("menu.reports"), "$root/cash/reports", open)
        }
        if (home.ledger != null) FinanceLink(session.finance("ledger.title"), "$root/general-ledger", open)
    }
    data.settings?.let { section ->
        NessieSection { FinanceLink(session.finance("bankSettings.settings"), "/admin/finance?section=$section", open) }
    }
}
